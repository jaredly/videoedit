# Faster Clip Speed Research

## Summary

VideoEdit can raise its custom clip-speed ceiling from 32x to 128x without
chaining exports or adding another codec pass. The premise that the native
pipeline is limited to 32x applies to the spectral **audio** time-pitch
algorithm, not to the silent video retiming used above the app's existing 8x
audio cutoff. Apple's documentation gives the spectral algorithm a variable
rate range of 1/32 through 32, while `AVMutableCompositionTrack` represents a
retime as a source-to-target time mapping and `scaleTimeRange` simply assigns
the target duration ([spectral algorithm](https://developer.apple.com/documentation/avfoundation/avaudiotimepitchalgorithm/spectral),
[`scaleTimeRange`](https://developer.apple.com/documentation/avfoundation/avmutablecompositiontrack/scaletimerange%28_%3Atoduration%3A%29),
[`AVAssetTrackSegment.timeMapping`](https://developer.apple.com/documentation/avfoundation/avassettracksegment/timemapping)).

A local AVFoundation probe against the checked-in four-second H.264 fixture
successfully exported direct 64x, 96x, and 128x compositions in one pass. Their
requested durations were 62.500 ms, 41.667 ms, and 31.250 ms; the encoded video
track durations were 61.667 ms, 41.667 ms, and 31.667 ms respectively. Repeating
`scaleTimeRange` on one track and nesting mutable compositions produced the same
final source-to-target mapping as one direct call, so those forms of "chaining"
do not add capability. A materialized two-export chain also completed, but is
unnecessary and would add another generation of encoding, temporary files,
progress phases, cancellation paths, and failure cleanup.

A disposable standalone WKWebView probe loaded the same fixture and accepted
effective `playbackRate` values of 64, 96, and 128; media time advanced at each
rate. This is encouraging but does not replace packaged-app verification across
the supported macOS range. The HTML standard explicitly permits a user agent to
throw `NotSupportedError` for a playback rate it does not support, which is why
the existing guarded assignment should remain and the final implementation must
repeat the packaged WKWebView check
([HTML media `playbackRate`](https://html.spec.whatwg.org/multipage/media.html#dom-media-playbackrate-dev)).

The recommended implementation is therefore a bounded contract change to 128x,
not a new multi-stage media architecture.

## Current Behavior

### Shared speed contract and editing

- `src/domain/speed.ts` defines the frontend contract as 1x through 32x in
  0.01 increments, with the preset shortcuts still limited to 1x/2x/4x and the
  audio cutoff fixed at 8x. `src/domain/speed.test.ts` covers those boundaries.
- `src-tauri/src/media/validate.rs` independently enforces the same 1x-32x
  range at the command/project trust boundary and uses
  `round(source_duration / speed)` for each clip's output duration.
- `src/components/ClipSpeedDialog.tsx` imports the shared bounds for its number
  input and validation text, so changing the frontend constant automatically
  changes the visible maximum. `src/App.test.tsx` and
  `tests/e2e/editor.spec.ts` currently assert 32 explicitly.
- The timeline and time mapping are already numeric rather than enum-based.
  `src/domain/time.ts` derives clip duration and source/output mappings from the
  multiplier, and `src/components/timelineGeometry.ts` gives even extremely
  short output clips a stable 16-pixel minimum width. Nothing in either module
  assumes 32 is the maximum.

### Preview

- `src/hooks/useEditedPlayback.ts` writes the active clip's speed directly to
  `HTMLVideoElement.playbackRate`, confirms the element retained that effective
  rate, and pauses cleanly if assignment is rejected.
- Preview audio is muted whenever the clip speed is above 8x and restored on a
  later eligible clip. This policy already covers every proposed new rate.
- The output playhead is derived from the element's source media time using the
  clip multiplier. A directly accepted 64x-128x rate therefore needs no new
  synchronization model.
- Repository history records that the packaged WKWebView previously accepted
  and advanced at 32x while Chromium rejected that rate. Browser Playwright
  tests can cover validation and muted state, but cannot prove maximum-rate
  playback in the actual desktop runtime.

### Native export

- `src-tauri/src/media/export.rs` inserts each source video range once, computes
  its final output duration through `clip_output_duration_us`, and performs one
  `scaleTimeRange_toDuration` call on the composition track. This is already the
  correct shape for 128x video.
- Audio is created only if at least one clip is at or below 8x. Faster clips use
  a muted filler range whose natural duration equals that clip's final output
  duration; eligible clips retain and scale their source audio. Raising the
  video maximum does not move the audio cutoff or invoke the spectral algorithm
  above its supported range.
- Existing native coverage exports at 8x and 32x and checks a mixed 8.01x/1x
  timeline for later-audio alignment. The new ceiling needs the same coverage
  at 128x, because a very short silent filler range can expose audio sample
  boundary behavior that the 8.01x case does not.
- Optional annotations are timed with the same rounded per-clip durations in
  `src-tauri/src/media/annotation.rs` and `src/domain/annotation.ts`. At 128x,
  retained-source second cues remain about 7.8 ms apart, well above the
  microsecond representation. Duplicate rounded cue handling already replaces
  an earlier cue at the same timestamp.

### Persistence and documentation

- Project files store `speed` as an ordinary JSON number in the existing
  version 1/2 clip shape. `src-tauri/src/media/project.rs` validates values with
  the current speed contract when loading and always writes structural format
  version 2.
- New builds will read all existing 1x-32x projects unchanged. Older builds will
  reject a newly saved project containing a rate above 32x as invalid. This is a
  one-way application-version compatibility limitation, but not a structural
  JSON migration; the earlier 15x-to-32x expansion likewise did not bump the
  project format.
- `README.md` advertises the current 32x maximum and must be updated with the
  final boundary while retaining the 8x audio statement.

## Empirical Findings

The temporary probes were kept outside the repository and did not modify
product code.

### AVFoundation composition/export

The probe compared four approaches on
`src-tauri/tests/fixtures/color-bars.mp4` with macOS media-service access:

| Requested rate | Direct final mapping | Direct encoded duration | Result |
| --- | --- | --- | --- |
| 32x | 4.000 s -> 0.125000 s | 0.125000 s | completed |
| 64x | 4.000 s -> 0.062500 s | 0.061667 s | completed |
| 96x | 4.000 s -> 0.041667 s | 0.041667 s | completed |
| 128x | 4.000 s -> 0.031250 s | 0.031667 s | completed |

For every rate, repeated scaling and an in-memory nested composition exposed
the same final mapping as direct scaling. AVFoundation flattened the operation
to the final source and target durations. A two-export materialized chain also
completed, confirming it is technically possible, but it did not improve the
result or bypass a limit encountered by the direct path.

The sandboxed probe initially failed even at the 32x control with
`AVFoundationErrorDomain -11800` / underlying `-12122`, matching the repository's
known requirement that native media integration tests receive macOS
media-service access. All rates completed when rerun with that access; the
sandbox failure is environmental rather than rate-related.

### WKWebView playback

The standalone WKWebView reported effective rates exactly equal to 32, 64, 96,
and 128. Over a roughly 220 ms sample, the looping four-second fixture advanced
to nonzero media times at every accelerated rate. The check used the platform
WebKit runtime but not the packaged Tauri executable, and it was run only on the
current macOS installation. Implementation verification should repeat the
probe in the packaged app and retain the existing rejected-assignment unit test.

## Recommended Implementation Shape

### Raise the shared maximum directly to 128x

Change `MAX_SPEED` in `src/domain/speed.ts` and
`src-tauri/src/media/validate.rs` to 128, including the native validation error
text and boundary fixtures. Keep `MIN_SPEED = 1`, `SPEED_STEP = 0.01`,
`SPEED_PRESETS = [1, 2, 4]`, and `MAX_AUDIO_SPEED = 8` unchanged.

The task explicitly names 64x, 96x, and 128x. Choosing 128x as the bounded
maximum admits all three, keeps the existing hundredth-step UI contract, and
creates a concrete native/runtime boundary to verify. There is no evidence in
the task that an unbounded or arbitrary maximum is needed.

### Preserve one-pass AVFoundation export

Do not add a speed-factor decomposition helper to production export code.
Continue computing the final rounded microsecond duration once and scale the
inserted video range directly to it. Above 8x, continue omitting or muting audio
exactly as today.

This preserves a single highest-quality encode, one progress stream, the
current cancellation flag, atomic temporary-destination install, and the
existing cleanup behavior. It also keeps annotation composition attached to
the final timeline rather than requiring its timing to be split across passes.

### Preserve direct preview with a guarded runtime check

Continue assigning the actual clip speed to `video.playbackRate`; do not cap it
at 32 or emulate the remaining factor with repeated seeks. The current machine's
WKWebView handles 128 directly, while a seek-driven fallback would make the
output playhead depend on wall-clock timing and asynchronous decoder seeks and
would be less accurate.

Keep `applyPlaybackRate`'s exception/effective-value check. Unit tests should
exercise accepted 128x assignment, muting, transitions back to an audible clip,
and rejected maximum assignment. Final verification must use the packaged
WKWebView, since Chromium behavior is not representative.

### Keep project format version 2

The serialized field type and structure do not change, and every previously
valid project remains valid. Treat the expanded numeric range as an application
capability change, consistent with the earlier 15x-to-32x expansion, rather than
a new structural project schema. Document that projects using rates above 32x
cannot be opened by older builds.

## Alternatives Considered

### Repeated `scaleTimeRange` calls on one composition track

This looks like `32x * remainingFactor`, but it is not a distinct processing
pipeline. The probe showed that the calls collapse to the same final segment
mapping as one direct scale. It adds arithmetic and range-shift risk without
changing export capability and is not recommended.

### Nested in-memory compositions

A 32x composition can be inserted as the source of another composition and
scaled again, but AVFoundation still exposes the outer track as the same final
source-to-target mapping. The probe completed, but its result and duration were
identical to direct scaling. It is not recommended.

### Materialize a 32x intermediate file, then export again

This is true chaining and completed in the probe. It is the fallback if a
future codec/runtime rejects a direct high-rate mapping. In the current app it
would unnecessarily add a second encode generation, intermediate storage,
cache naming, cleanup on launch, two-stage progress weighting, cancellation
between stages, and annotation/audio decisions across files. It should not be
implemented while direct one-pass export works.

### Replace export with `AVAssetReader`/`AVAssetWriter`

A custom reader/writer pipeline could retimestamp or select video sample buffers
with full control and one final encode. It would also replace the app's proven
composition/export-session path, require significantly more AVFoundation
bindings and error handling, and complicate transforms, annotations, progress,
and cancellation. This is disproportionate to a constant-range expansion.

### Cap live preview at 32x and seek over the remainder

This could approximate high-speed playback where the webview rejects the true
rate. It would repeatedly seek compressed media, making frame delivery and the
output clock dependent on decoder latency. The current WKWebView accepts 128x,
so this lower-fidelity fallback is not recommended.

## Compatibility and Edge Cases

- The minimum legal 10,000-microsecond source clip has a rounded 78-microsecond
  model duration at 128x, compared with 313 microseconds at 32x. Both are much
  shorter than a typical encoded frame, so container duration can quantize to
  media timescale/frame boundaries. Domain and native calculations should stay
  in rounded microseconds; integration tests should allow a small encoding
  tolerance rather than require exact container duration.
- The existing 120 ms native tolerance is larger than the entire output of the
  four-second fixture at 64x-128x and would not meaningfully validate the new
  rates. High-speed fixture assertions should use a focused tolerance (the probe
  differed from requested duration by less than 1 ms) or explicitly bound the
  result to approximately one output frame.
- All new rates remain above the 8x audio cutoff, so no audio algorithm or UI
  disclosure change is required. Mixed timelines still need a 128x-silent to
  1x-audible integration case to prove later audio starts at the correct output
  time.
- Multiple retained-source seconds can pass within one output video frame at
  128x. Annotation cue construction remains mathematically consistent, but a
  viewer can only see the label selected for encoded frames. That is inherent
  in the source/output frame rate, not a cue-timing error.
- Browser-only demo tests must not infer packaged WebKit support from Chromium.
  They can assert the 128x value, muted state, timeline geometry, and validation;
  actual rate advancement belongs to packaged runtime verification.
- Frontend and Rust maximums remain duplicated constants. They must change in
  the same implementation and retain cross-layer boundary tests; introducing a
  build-time shared schema is unnecessary for this scoped change.

## Testing Strategy

### Frontend unit and app tests

- Update `src/domain/speed.test.ts` to accept 64, 96, and 128, reject 128.01,
  and format 128 without trailing decimals.
- Add a 128x duration/mapping case in the domain tests, including a short clip,
  so rounded integer-microsecond behavior stays explicit.
- Extend `src/hooks/useEditedPlayback.test.tsx` to verify accepted 128x
  assignment is muted and a later eligible clip restores its actual rate and
  audio. Keep the existing rejected-setter case at the new maximum.
- Update `src/App.test.tsx` for the dialog maximum, error text, saved value, and
  undo/redo behavior at 128x.

### Browser end-to-end tests

- Change the high-speed workflow in `tests/e2e/editor.spec.ts` to enter 128,
  assert the `Clip 1, 128x` label, shortened/stable clip geometry, and muted
  preview, then return to 8x and confirm audio restoration.
- Do not require Chromium to play at 128x. Keep real-media playback assertions
  at a Chromium-supported fractional or 8x rate.
- Update speed-dialog screenshots only if the wider maximum or validation text
  changes rendered layout.

### Rust and native tests

- Update validation boundary coverage for 64, 96, 128, and 128.01, including
  exact rounded durations such as `4_000_000 / 128 = 31_250` microseconds.
- Export the deterministic video fixture directly at 64x, 96x, and 128x and
  assert completion, no audio for an audio-bearing source, correct dimensions,
  and a duration tolerance narrow enough to detect a wrong rate.
- Add a mixed 128x/1x audio export case and verify the audio track remains
  aligned with the final video duration and the eligible range.
- Export at 128x with annotations enabled and verify at least one output frame
  contains the expected high-speed label. Keep existing cancellation,
  destination preservation, and abandoned-file tests unchanged.

### Packaged verification

- Build and launch the production Tauri app, load the checked-in fixture via
  the scoped asset protocol, and probe requested/effective playback plus media
  advancement at 32, 64, 96, and 128.
- Exercise a mixed 128x/1x timeline in the app, confirm mute restoration and
  playhead completion, export it, and inspect output duration/audio alignment.
- Run the normal frontend, build, E2E, formatting, clippy, and Rust suites after
  the focused checks pass.

## Design Decisions

### Decisions made

#### Make 128x the new maximum

Rationale: it covers every rate named in the task, remains a bounded and
testable product contract, and passed direct native export and WKWebView probes
on the current machine.

Implementation consequence: change frontend/native maximum constants and
their tests/UI text from 32 to 128 while preserving 0.01 increments.

#### Use one direct video retime rather than chained speedups

Rationale: direct AVFoundation exports completed through 128x, while repeated
and nested scaling reduced to the identical final time mapping. A materialized
chain adds cost and failure modes without enabling the requested rates.

Implementation consequence: leave the export composition architecture intact;
only expand validation and add meaningful high-rate integration coverage.

#### Keep audio silent above 8x

Rationale: the 32x documented ceiling belongs to the spectral audio algorithm,
and the existing 8x cutoff already avoids its unstable high-rate region while
preserving mixed-timeline alignment.

Implementation consequence: do not change `MAX_AUDIO_SPEED`, dialog disclosure,
preview muting policy, or eligible-audio scaling; add a 128x mixed-audio test.

#### Keep direct guarded WKWebView playback

Rationale: the current platform WebKit accepted and advanced at 128x, and the
existing hook already handles user-agent rejection coherently. Seek-stepping
would be a less accurate second playback engine.

Implementation consequence: continue assigning the clip's actual multiplier,
expand hook coverage, and make packaged runtime verification a completion gate.

#### Keep project format version 2

Rationale: `speed` remains the same JSON number field and older project values
remain a valid subset. The change expands a validation constraint but does not
alter the document structure.

Implementation consequence: no migration code is needed; note that older app
builds cannot load newly saved speeds above their own maximum.
