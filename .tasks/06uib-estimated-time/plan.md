# Plan: Export Time Remaining

## Objective

Add a coarse estimated time remaining to the exporting state of the existing
modal. The modal must continue to show native percent progress and Cancel,
display `Estimating time remaining...` until live progress has advanced for at
least two seconds, then show a rounded label such as
`About 35 seconds remaining`. If native progress reaches 100% before the
terminal event, show `Finishing export...`.

Derive the estimate in the React frontend from the existing monotonic Tauri
progress events. Keep Rust export behavior, event payloads, persisted projects,
preview-proxy progress, and terminal modal states unchanged.

## Planning Inputs

- `AVAssetExportSession.progress()` supplies only a `0...1` completion
  fraction. The backend already clamps regressions, polls every 100 ms, and
  emits only increasing values; it does not supply a wall-clock ETA.
- The estimator belongs beside `useExport`, not in `src/domain/time.ts`, because
  it is transient export-presentation policy rather than edited media time.
- Use `performance.now()` and explicit sample timestamps so elapsed time is
  monotonic in production and deterministic in tests.
- Estimate from a rolling rate spanning up to roughly 10 seconds. Require at
  least two seconds between the selected baseline and newest advancing sample
  before exposing a number.
- Keep the displayed estimate coarse: five-second buckets below one minute,
  whole-minute buckets through one hour, and hour/minute units above one hour.
  Round upward and prefix numeric estimates with `About`.
- Preserve `Estimating time remaining...` for short exports that complete
  before the warm-up threshold. Do not add a cosmetic countdown between native
  progress events.
- Keep timing samples in a ref and only update the rendered label when its
  formatted bucket changes. Progress itself remains normal React state.
- Reset the estimator and `exportId.current` together after destination
  confirmation and before `startExport`. This prevents a previous export ID or
  sample window from rejecting/contaminating a repeated export's earliest
  progress.
- Preserve the existing compact dialog width and add one stable-height,
  wrapping status line beneath the bar/percentage row.
- Research contains no unanswered `Needs input` items.
- Relevant frontend baseline verification passed: `pnpm test` reports 12 files
  and 67 tests, and `pnpm build` succeeds. The frontend-only scope does not
  depend on the pre-existing native test that failed to produce a completion
  summary during research.

## Phase 1: Implement and Prove the Pure Estimator

### Files and modules

- Add `src/hooks/exportEstimate.ts`.
- Add `src/hooks/exportEstimate.test.ts`.

### Work

1. Define named policy constants for a `2_000ms` minimum observation span and a
   `10_000ms` rolling window. Keep them in the estimator module so later tuning
   does not affect hook or component contracts.
2. Define small exported types for a `{ progress, timeMs }` sample and estimator
   state. Provide a fresh-state factory instead of sharing a mutable module
   singleton across exports or tests.
3. Add a pure update function that accepts the previous estimator state, a
   native progress fraction, and an explicit monotonic timestamp. Return the
   next state and `remainingSeconds: number | null` without reading clocks or
   mutating the input.
4. Accept only finite timestamps that advance beyond the last accepted sample
   and finite, strictly increasing progress in the open interval `0...1`.
   Ignore zero, duplicate/regressing progress, invalid values, and progress at
   one for rate calculation.
5. Keep a bounded rolling window. After it exceeds 10 seconds, retain the last
   sample at or before the cutoff as the comparison baseline plus newer
   samples, so the computed span stays close to the desired window without
   losing its boundary point.
6. Before the full window exists, compare the newest sample with the first
   accepted sample. Return no estimate until their span is at least two seconds
   and both elapsed time and progress delta are positive.
7. Compute `ratePerSecond = progressDelta / elapsedSeconds`, then
   `remainingSeconds = (1 - newestProgress) / ratePerSecond`. Return `null` for
   non-finite, zero, or negative rate/results rather than leaking `NaN` or
   infinity into UI state.
8. Add a pure formatter that accepts current progress and optional remaining
   seconds and returns the complete visible label:
   - progress below one with no valid estimate:
     `Estimating time remaining...`;
   - progress at or above one: `Finishing export...`;
   - below 60 seconds: ceil to the next multiple of five and render
     `About N seconds remaining`;
   - 60 seconds through 60 minutes: ceil to whole minutes with correct
     singular/plural;
   - above 60 minutes: ceil to whole minutes, split into hours and remaining
     minutes, omit a zero-minute suffix, and pluralize both units.
9. Clamp/normalize formatter inputs defensively. Invalid, absent, or
   nonpositive estimates must fall back to estimating while progress is below
   one and must never display zero seconds remaining.

### Error cases

- Empty estimator state and a single positive sample.
- Zero progress, duplicate values, regressions, progress outside `0...1`,
  `NaN`, and infinity.
- Duplicate, regressing, non-finite, and negative timestamps.
- A positive progress delta observed for less than two seconds.
- A very slow positive rate that produces a large but finite multi-hour ETA.
- Progress immediately below one and exactly at one.
- Rolling-window pruning when a speed change occurs after more than 10 seconds.
- Singular and plural seconds, minutes, and hours; exact unit boundaries; and
  an exact-hour result with no minute suffix.

### Tests and validation

- Prove invalid/nonadvancing samples leave the estimator stable and do not
  produce an ETA.
- Feed a known linear sequence and assert the projected seconds before and
  after the warm-up boundary.
- Feed an old slow segment followed by a faster recent segment and prove stale
  samples are removed and the result adapts to the recent 10-second rate.
- Assert all formatter buckets and boundary copy, including estimating and
  finishing states.
- Run `pnpm test -- src/hooks/exportEstimate.test.ts` and `pnpm build`.

### Exit gate

The estimator is pure, bounded, deterministic, resilient to malformed samples,
and fully defines the user-visible ETA copy without depending on React, Tauri,
or real elapsed time.

## Phase 2: Integrate Per-Export Timing and Lifecycle

### Files and modules

- Update `src/hooks/useExport.ts`.
- Add `src/hooks/useExport.test.ts`.
- Update `src/App.test.tsx` for application-level propagation and terminal UI
  regression coverage.

### Work

1. Add an estimator ref created from the Phase 1 fresh-state factory and a
   rendered `timeRemaining` label state initialized to the estimating copy.
   Return `timeRemaining` from `useExport` with the existing status, progress,
   terminal data, and actions.
2. When the user cancels the save panel, leave all current export state alone.
   When a path is confirmed, reset status/progress/error/destination as today,
   reset `exportId.current` to `null`, create a fresh estimator state, and reset
   the label before invoking `client.startExport`.
3. Continue rejecting events whose ID conflicts with a known current export.
   Preserve the current early-event behavior in which the first event can claim
   an empty `exportId.current`, then reconcile with the ID returned by
   `startExport`.
4. For a matching event with `status === "exporting"`, use the event's accepted
   monotonic progress and `performance.now()` to advance the estimator. Format
   the returned result and update label state through a functional setter that
   returns the existing string when the coarse label is unchanged.
5. Continue clamping rendered progress monotonically. Ensure estimator input
   follows the same accepted progress order so a duplicate/regressing event
   cannot alter ETA while `Math.max` preserves the visible percentage.
6. On completed, failed, or cancelled events, preserve all existing destination
   and error behavior and clear/reset estimator history. The dialog will not
   render the ETA outside exporting status, but state must still be clean for a
   later export.
7. On synchronous/asynchronous `startExport` rejection, set failed/error as
   today and clear estimator history so a retry starts fresh. On dismiss, clear
   transient ETA state together with returning a terminal status to idle.
8. Do not add ETA data to `ExportProgress`, `MediaClient`, native commands, or
   the demo/native event contract.

### Error cases

- Destination selection is cancelled before export starts.
- A progress event arrives before `startExport` resolves its ID.
- An event arrives for a different known export ID.
- Duplicate or regressing progress arrives despite backend guarantees.
- Exporting progress reaches one before a completed event.
- Export completes, fails, or is cancelled during estimating or after a numeric
  label is visible.
- `startExport` rejects after state entered exporting.
- A second export starts after dismissal and must not reuse the old ID, sample
  timestamps, rate, destination, error, or label.
- Hook unmount disposes the listener without leaving pending React updates.

### Tests and validation

- In `useExport.test.ts`, use the repository's existing `renderHook`, `act`, and
  mocked `MediaClient` conventions. Stub `performance.now()` with a mutable
  deterministic value rather than fake real-time waits.
- Assert a confirmed start exposes exporting, 0%, and the estimating label;
  cancelling the path leaves the hook idle.
- Emit two matching advancing events at a span below and then at/above two
  seconds. Assert percent remains exact and the ETA changes only after warm-up.
- Emit an unrelated ID after the current ID is known and assert neither percent
  nor ETA changes.
- Emit an exporting event at progress one and assert the finishing label, then
  emit terminal completed/failed/cancelled events and assert existing terminal
  data plus clean ETA lifecycle.
- Complete/dismiss a first export, make `startExport` return a second ID, and
  prove the second run begins in estimating state and accepts its earliest
  progress rather than retaining the first ID/rate.
- Cover a rejected `startExport` and verify failed/error state contains no
  visible stale estimate.
- Extend the existing `App.test.tsx` export test to assert the estimating copy,
  an intermediate numeric label produced with deterministic clock/progress,
  `Finishing export...`, terminal copy, and Reveal behavior through the complete
  prop chain.
- Run
  `pnpm test -- src/hooks/exportEstimate.test.ts src/hooks/useExport.test.ts src/App.test.tsx`
  and `pnpm build`.

### Exit gate

Every confirmed export owns an independent estimate window and ID lifecycle;
matching native progress drives a stable formatted label, unrelated events are
ignored, and all existing terminal/cancel/reveal behavior remains intact.

## Phase 3: Render, Stabilize, and Verify the Modal Experience

### Files and modules

- Update `src/App.tsx`.
- Update `src/components/ExportDialog.tsx`.
- Update `src/components/ExportProgress.tsx`.
- Update `src/styles.css`.
- Update the demo timing in `src/media/client.ts` without changing its
  interface or event shape.
- Update `tests/e2e/editor.spec.ts`.
- Add reviewed Playwright baselines for the exporting modal at normal and
  minimum viewport sizes; preserve the existing completion baseline unless the
  intentional modal geometry requires a reviewed update.

### Work

1. Pass `exporting.timeRemaining` from `App` through a required
   `ExportDialog` prop to `ExportProgress`. Keep the prop scoped to the
   exporting branch; terminal dialog content does not need a placeholder ETA.
2. Extend `ExportProgress` to render the existing progress element and rounded
   percentage plus a second-line status label. Give the native `<progress>` an
   accessible export-progress label while preserving its determinate value and
   max.
3. Mark the changing time text as one atomic polite status region. Because the
   hook emits only coarse formatted-label changes, assistive technology will
   not receive every raw 100 ms progress update.
4. Extend `.export-meter` into two rows or add one unframed inner wrapper. Keep
   the bar and fixed-width percent aligned on the first row; span the ETA label
   across both columns on the second row.
5. Give the status row an explicit minimum height and normal wrapping/line
   height. Preserve the dialog width, 7px-or-less corner treatment, icon/title
   alignment, action column, and stable Cancel position from the first
   estimating render through numeric and finishing labels.
6. Do not add another card, explanatory UI, tooltip, setting, or new action.
   The new line is status content within the existing modal.
7. Lengthen the deterministic demo export just enough to exercise the real
   two-second warm-up and leave time to capture both viewports. Use explicit
   delay/progress pairs rather than multiplying an index, for example a first
   positive event near 200 ms, a second after roughly 2.4 seconds, a later
   progress event, and completion around five seconds. Keep the same export ID,
   progress values, completed destination, and terminal event semantics.
8. In the existing export Playwright scenario, assert the initial estimating
   copy before warm-up, wait for the deterministic `About ... remaining` label,
   and capture the in-progress modal at `1180x760`.
9. While the numeric estimate is held by the demo schedule, resize to the
   application's `900x620` minimum, assert the complete label and controls fit,
   and capture a second in-progress baseline. Restore `1180x760` before waiting
   for completion so the existing `export-complete.png` baseline continues to
   represent its current viewport.
10. Assert the ETA status is gone after `Export complete`, and retain the
    existing completion screenshot and completion-action behavior.

### Error cases

- Long multi-hour copy at the minimum dialog width.
- Estimating, numeric, and finishing labels must not move or overlap Cancel.
- Percentage text changing from one to three digits must remain in its fixed
  column.
- Polite status semantics must not replace the dialog title or make the
  decorative spinner meaningful to assistive technology.
- Screenshot timing must wait for the numeric text, not use arbitrary sleeps;
  demo completion must remain comfortably within Playwright's timeout.
- Resizing during export must not change progress, ETA calculation, or modal
  state.
- Completed, failed, and cancelled layouts must remain free of an empty status
  row.

### Tests and validation

- Run `pnpm test` and `pnpm build` after component/prop changes.
- Generate the two intentional in-progress baselines with Playwright's update
  mode, inspect both images for readable text and nonoverlapping bar, percent,
  icon, and Cancel controls, then rerun `pnpm test:e2e` without update mode.
- Confirm the existing normal-size completion screenshot remains unchanged or
  review only the minimal expected vertical geometry change if a baseline
  update is unavoidable.
- Run the final frontend gate:

```sh
pnpm test
pnpm build
pnpm test:e2e
git diff --check
```

- Inspect the final diff and confirm no Rust source, Cargo metadata, generated
  `dist` output, project schema, or unrelated task artifact entered the change
  set. Native format/lint/tests are unnecessary unless implementation crosses
  the planned frontend-only boundary.

### Exit gate

The real browser shows estimating, warmed numeric ETA, and terminal states at
the supported normal and minimum viewports without overlap or layout churn;
all frontend verification and reviewed screenshots pass.

## Documentation

Do not update `README.md`. The ETA is self-contained status feedback in an
existing export flow and does not change setup, supported media, commands,
project format, or a documented limitation. Record implementation commands,
results, and any environment caveats later in `implementation-log.md` during
the implementation stage.

## Out of Scope

- Backend-generated or persisted ETA values, Tauri event/type changes, Rust
  export changes, or migration to newer AVFoundation async progress APIs.
- ETA before the first export begins, hardware/media benchmarking, historical
  throughput storage, cross-export calibration, or predicted completion clock
  timestamps.
- A countdown that changes without native progress, pausing/resuming export,
  background render queues, system notifications, or closing the modal while
  export continues.
- Applying the estimator to preview-proxy generation or any other loading UI.
- Changes to percent semantics, export quality, annotations, audio processing,
  cancellation, temporary-file cleanup, destination selection, reveal, or
  terminal error handling beyond preserving current behavior.
- General modal redesign, new settings, unrelated accessibility refactors,
  localization infrastructure, or dependency additions.
- Creating an implementation log, editing product code during planning, or
  committing; those belong to later workflow stages.

## Completion Criteria

1. A confirmed export immediately shows `Estimating time remaining...` beneath
   the unchanged determinate bar and percentage.
2. After at least two seconds of advancing matching progress, the modal shows a
   finite, upward-rounded `About ... remaining` label derived from a recent
   rolling rate.
3. Progress at 100% while status is still exporting shows
   `Finishing export...`; terminal completed, failed, and cancelled dialogs do
   not render ETA content.
4. Invalid, duplicate, regressing, unrelated-ID, or insufficient samples never
   produce `NaN`, infinity, zero remaining, or a misleading numeric estimate.
5. Every confirmed export resets its ID, sample window, displayed label,
   destination, error, and progress; a repeated export cannot reuse the prior
   estimate or reject its new early progress as stale.
6. The ETA's coarse label updates do not shift modal actions or overlap the
   icon, bar, percentage, or Cancel control at `900x620` or `1180x760`, and its
   polite status semantics remain usable with assistive technology.
7. Rust export code, Tauri commands/events, `ExportProgress`, persisted project
   data, preview preparation, and documented product behavior remain unchanged.
8. Focused estimator/hook/application tests, `pnpm test`, `pnpm build`,
   `pnpm test:e2e`, reviewed in-progress screenshots, and `git diff --check`
   all pass.
