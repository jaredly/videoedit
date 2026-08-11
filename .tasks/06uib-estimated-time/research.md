# Research: Export Time Remaining

## Summary

The export modal can show a useful estimated time remaining without changing the
Rust backend or the Tauri event contract. The backend already polls
`AVAssetExportSession.progress()` every 100 ms and emits increasing completion
fractions. The frontend can measure the monotonic time between those samples,
estimate the recent completion rate, and project the remaining fraction.

The estimate should be deliberately coarse. Show `Estimating time remaining...`
until at least two seconds of advancing progress have been observed, then show
copy such as `About 35 seconds remaining` or `About 3 minutes remaining`. Keep
the existing percent visible, and switch to `Finishing export...` if progress
reaches 100% before the terminal completion event. This avoids displaying an
unstable early number as if AVFoundation had supplied a guaranteed completion
time.

This is presentation state for one running export. It does not belong in the
persisted project, the edit domain, or the native event payload. A small pure
estimator/formatter beside the export hook will make the timing policy directly
testable while `useExport` remains responsible for resetting samples between
exports.

## Current Behavior

### Native progress source

- `src-tauri/src/media/export.rs:304-325` starts an asynchronous
  `AVAssetExportSession`, polls it every 100 ms, clamps native progress to
  `0.0...1.0`, prevents regressions, and calls the progress callback only when
  the value increases.
- `src-tauri/src/commands/media.rs:286-334` runs export on a named worker thread
  and forwards each callback as an `export-progress` Tauri event. The event
  contains `exportId`, `progress`, `status`, and optional terminal destination or
  error data.
- Successful export emits an exporting event at `1.0` from
  `src-tauri/src/media/export.rs:341-352`, installs the temporary file at the
  destination, and then emits a separate completed event at `1.0`. A brief
  `progress === 1 && status === "exporting"` state is therefore valid.
- The same native `ExportProgress` structure is also used for preview-proxy
  generation. Adding an ETA field there would widen two IPC flows even though
  only the export modal needs it.

Apple documents the legacy `progress` property only as a completion value from
0 to 1; it does not promise a wall-clock estimate or a constant relation between
fraction and elapsed time ([`AVAssetExportSession.progress`](https://developer.apple.com/documentation/avfoundation/avassetexportsession/progress)).
Newer SDKs expose progress through `states(updateInterval:)`, but that API still
describes export state/progress rather than a guaranteed finish time
([`states(updateInterval:)`](https://developer.apple.com/documentation/avfoundation/avassetexportsession/states%28updateinterval%3A%29)).
Migrating the native adapter would not remove the need to estimate time from
observed progress, and it would be unrelated to this UI request.

### Frontend state and modal

- `src/hooks/useExport.ts:5-61` owns status, completion fraction, terminal data,
  start/cancel/reveal actions, and the event subscription. It already clamps
  progress monotonically with `Math.max`.
- `src/App.tsx:284-291` passes the hook state to `ExportDialog`.
- `src/components/ExportDialog.tsx:14-37` renders a modal for every non-idle
  export state. During export it shows the title, spinner, progress component,
  and Cancel action.
- `src/components/ExportProgress.tsx:1-8` currently renders only a native
  `<progress>` element and rounded percent.
- `src/styles.css:139-146` gives the dialog a compact two-column grid and the
  meter one flexible bar column plus a fixed percentage column. The existing
  width can accommodate one short status line beneath the meter without
  widening the dialog.

The estimator should start only after the user confirms a destination. Time
spent deciding in the save panel is not export time. It should reset on every
confirmed start and be discarded on completed, failed, cancelled, or dismissed
states.

One adjacent lifecycle issue matters to repeated exports: `exportId.current`
survives dismissal. A new worker can theoretically emit progress before
`startExport` resolves with its new ID, and the listener will reject that event
because it still sees the previous ID. Resetting the ref when a newly confirmed
export starts lets the existing early-event behavior accept the new ID and also
ensures ETA samples never cross export boundaries.

### Existing coverage

- `src/App.test.tsx:352-365` covers starting an export, receiving the terminal
  event, and revealing the completed file. It does not emit an intermediate
  event or test the progress UI.
- `tests/e2e/editor.spec.ts:288-305` waits for the deterministic demo export to
  finish and snapshots only the completed dialog.
- `src/media/client.ts:162-175` makes the demo export finish in 480 ms. That is
  too short for a responsibly warmed-up numeric ETA, although it can cover the
  initial estimating state unless its timing is adjusted for an in-progress
  browser test.
- There is no direct test for `useExport` and no pure export-estimation helper.

Baseline verification before this research change is clean for the relevant
frontend: `pnpm test` passes 12 files and 67 tests, and `pnpm build` succeeds.
`cargo test --manifest-path src-tauri/Cargo.toml` reaches
`avfoundation_export_preserves_large_annotation_cue_sequences` but, on this
machine, exits without Cargo's normal completion summary. The proposed change
does not touch native code, but this pre-existing native-suite behavior should
not be misreported as a successful baseline run.

## Recommended Estimation Model

Use progress rate observed in the webview, timed with `performance.now()`.
`performance.now()` is monotonic, so a system clock adjustment cannot make a
sample interval negative or distort the estimate.

Maintain a small per-export sample window containing `{ progress, timeMs }`:

1. Accept only finite, strictly increasing progress in the open interval
   `0...1`. Terminal and duplicate values do not establish a new rate.
2. Record the first positive progress point as the baseline but do not estimate
   from it alone. Starting at the first native progress point avoids projecting
   one-time composition setup latency across all remaining work.
3. Retain enough samples to compare the newest point with a point roughly 10
   seconds earlier. Before 10 seconds, use the first point. A rolling window
   adapts if a later section, audio processing, or burned-in annotation changes
   throughput while remaining much less noisy than adjacent 100 ms samples.
4. Do not expose a number until the selected points span at least two seconds
   and progress advanced during that span. Keep showing the estimating state
   for exports that finish before this threshold.
5. Calculate `ratePerSecond = progressDelta / elapsedSeconds` and
   `remainingSeconds = (1 - currentProgress) / ratePerSecond`. Reject non-finite
   or nonpositive results instead of displaying them.
6. Recalculate only when native progress advances. Do not run a cosmetic
   countdown timer: if native progress stalls, decrementing a clock-derived
   label would falsely imply continued measured advancement.

The exact 10-second window and two-second warm-up are policy constants and
should be named beside the helper. They can be tuned after observation without
changing hook or component contracts. The calculation should consume an
explicit sample timestamp so tests need no real delays.

This estimate is inherently empirical. Export cost varies with source format,
resolution, edit speeds, audio processing, annotations, and machine load.
AVFoundation may also parallelize exports on supported Macs by default, which
can change throughput ([`allowsParallelizedExport`](https://developer.apple.com/documentation/avfoundation/avassetexportsession/allowsparallelizedexport)).
Coarse copy and a warm-up communicate that uncertainty more honestly than a
second-by-second predicted completion timestamp.

## Presentation and Accessibility

Keep the existing percent and bar. Add a stable second line within
`ExportProgress`:

- Before a valid estimate: `Estimating time remaining...`
- Under one minute: round up to a five-second bucket, for example
  `About 35 seconds remaining`
- From one minute through one hour: round up to whole minutes, with correct
  singular/plural copy
- Above one hour: show coarse hours and remaining minutes
- At 100% while still exporting: `Finishing export...`

Round upward so the label does not say zero seconds while work remains. The
word `About` and coarse buckets reduce distracting churn and avoid false
precision. Apple recommends determinate progress for file conversion, but also
emphasizes accuracy and warns that uneven progress undermines trust
([Human Interface Guidelines: Progress indicators](https://developer.apple.com/design/human-interface-guidelines/progress-indicators)).

Give the estimate row a stable minimum height so warming up and changing from
seconds to minutes cannot move the Cancel button. Let text wrap at the existing
minimum app width rather than widening the modal. The changing text should use
a polite status/live-region treatment, but React state should change the
formatted label only when its coarse bucket changes so assistive technology is
not asked to announce every 100 ms progress event. The native `<progress>` and
visible percentage remain the exact completion indicators.

## Implementation Shape

### Pure timing helper

Add a focused module near the export hook, for example
`src/hooks/exportEstimate.ts`, containing:

- the sample/window types and named warm-up/window constants;
- a pure function or small state reducer that accepts a progress value and
  monotonic timestamp and returns the updated sample state plus optional
  remaining seconds;
- a pure formatter that maps optional seconds and current progress to the
  visible status copy.

This is export UI behavior rather than edit-domain time mapping, so it should
not be added to `src/domain/time.ts`. It also does not justify a general timing
framework or dependency.

### Hook lifecycle

Extend `useExport` with estimator state/ref storage and expose one formatted
`timeRemaining` string or an optional seconds value to the dialog. Prefer
exposing semantic data plus a formatter in the progress component if future
localization is expected; for the current nonlocalized application, a formatted
string keeps the component contract small.

On a confirmed start, reset progress, error, destination, `exportId.current`,
and all ETA samples together. For matching `exporting` events, feed the
monotonically accepted progress and `performance.now()` to the helper. Terminal
events should clear the estimate; the dialog does not render it outside the
exporting state in either case.

Do not put sample arrays in React state. They are calculation history, not
rendered application state, and a ref avoids an extra render beyond the
progress/label update already caused by each event.

### Component and CSS changes

Pass the new ETA value through `App` and `ExportDialog` to `ExportProgress`.
Render it under the existing bar/percent row, and extend `.export-meter` or add
an unframed wrapper rather than introducing another card. Preserve the dialog's
current width, action placement, and terminal layouts.

The demo client may remain fast for ordinary development. For deterministic
browser coverage of the numeric state, either lengthen only the demo export
schedule to cross the warm-up threshold or expose a test-only deterministic
clock/progress sequence through the existing demo implementation. Lengthening
one export by a few seconds is the simpler option and does not affect native
behavior.

## Alternatives Considered

### Backend-generated ETA

Rust could timestamp progress callbacks and append `estimatedRemainingSeconds`
to `ExportProgress`. This centralizes calculation near AVFoundation, but it has
no better input than the frontend: both see the same completion fractions. It
also changes the serialized type, export events, preview events, TypeScript
types, demo client, and tests. Keep the native contract factual and derive the
display estimate at the presentation boundary.

### Whole-export average from zero

The minimal formula is `elapsed * (1 - progress) / progress`, measured from the
moment export starts. It can produce a number after the first event, but it
assumes initial setup time repeats proportionally and is extremely unstable at
small progress values. It is suitable as a prototype, not as the recommended
user-facing behavior.

### Adjacent-sample rate

Using only the latest two 100 ms samples adapts quickly, but normal scheduling
and progress quantization can make the ETA oscillate on almost every event. A
short rolling window provides enough responsiveness without requiring an
additional smoothing algorithm.

### Predict from edited duration or output file size

Edited duration is already known, and AVFoundation can estimate output media
duration or file length, but neither value says how quickly the current Mac can
decode, composite, annotate, process audio, and encode it. A useful pre-export
estimate would require a calibrated history keyed by media characteristics and
hardware. That adds persistence, invalidation, privacy, and cold-start problems
for little benefit when live progress is already available.

### Persist historical export throughput

Past exports could seed an immediate estimate and then converge on live data.
This may help a future render queue, but the app currently performs one modal
export at a time and has no preferences/history store. Hardware load and media
features also make old samples poor predictors. Start with current-export
measurements and revisit history only if real use shows the warm-up is a
problem.

## Test Strategy

### Pure unit tests

- No estimate is produced from zero, one sample, duplicates, regressions,
  non-finite progress, non-finite time, or insufficient observation time.
- A known linear sample sequence produces the expected remaining seconds.
- The rolling window discards stale rate history and adapts to a faster or
  slower later segment.
- Progress near one remains finite; progress at one formats as finishing rather
  than zero seconds remaining.
- Formatting covers under-ten-second, five-second, singular/plural minute,
  hour, and invalid/absent estimates.

### Hook/application tests

- Starting export immediately shows the estimating state while preserving 0%
  and Cancel.
- Advancing a mocked monotonic clock and emitting matching intermediate events
  displays the expected coarse ETA and percentage.
- A second export does not reuse samples or the previous export ID.
- Events for another export ID do not alter progress or ETA.
- Completion, failure, cancellation, and a rejected `startExport` do not leave
  stale ETA text visible.

### Browser/layout tests

- Capture the in-progress modal after the deterministic demo crosses the
  warm-up threshold and assert the numeric remaining-time text.
- Verify the modal at the app's minimum and normal viewport sizes so the extra
  line does not overlap the icon, percentage, or Cancel action.
- Preserve the existing completion screenshot and terminal actions; ETA must
  disappear when `Export complete` replaces `Exporting video`.

Implementation verification should run `pnpm test`, `pnpm build`, and
`pnpm test:e2e`. Native tests are unnecessary if the implementation follows the
recommended frontend-only boundary; if Rust event types or export code are
changed despite that recommendation, the complete Rust format, lint, and test
suite becomes required.

## Compatibility and Migration

- There is no project-file migration, saved-state migration, or destination
  behavior change.
- There is no Tauri command or event-payload migration.
- The estimator uses browser-standard monotonic timing and existing progress
  events, so it does not raise the application's macOS requirement.
- Cancellation, temporary-file cleanup, completion, failure, reveal, and
  preview-proxy behavior remain native responsibilities and are unchanged.
- ETA exists only while a single export is running. Closing/dismissing terminal
  state and beginning another export must always create a fresh estimator.

## Design Decisions

### Decisions made

#### Derive ETA in the frontend from live native progress

Rationale: the frontend already receives every increasing completion sample,
and AVFoundation does not supply a guaranteed wall-clock finish time through
the current API.

Implementation consequence: keep Rust, Tauri commands, serialized event types,
and the demo/native client interface unchanged; extend the export hook and
modal props only.

#### Use a rolling measured rate with a two-second warm-up

Rationale: a rolling window is steadier than adjacent samples, adapts better
than a whole-export average, and avoids projecting one-time setup cost. The
warm-up prevents the first small progress value from creating a misleading
number.

Implementation consequence: add a small pure estimator with explicit
timestamps, a roughly 10-second window, and deterministic unit coverage. Short
exports may show only the estimating state before completing.

#### Present a coarse time remaining, not a completion clock time

Rationale: export throughput can change and the native fraction is not a
runtime guarantee. `About N seconds/minutes remaining` communicates uncertainty
more accurately than a precise timestamp.

Implementation consequence: round seconds to five-second buckets, longer
estimates to minute/hour units, and update assistive status only when the
formatted bucket changes.

#### Preserve percent and explicitly represent warm-up and finalization

Rationale: percent is the factual native signal. `Estimating time remaining...`
is honest before enough data exists, while `Finishing export...` covers the
valid gap between a 100% exporting event and terminal completion.

Implementation consequence: add one stable-height line under the meter and
render it only for exporting status; do not replace the current progress bar,
percentage, spinner, or Cancel control.

#### Reset estimator and export identity together for each confirmed export

Rationale: ETA samples are meaningful only within one export, and the retained
previous export ID can reject a new worker's earliest event.

Implementation consequence: clear the sample ref, rendered ETA, progress, and
`exportId.current` after path confirmation and before invoking `startExport`.
