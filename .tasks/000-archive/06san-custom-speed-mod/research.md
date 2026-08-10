# Custom Speed Multiplier Research

## Summary

The current application treats clip speed as the closed set `1 | 2 | 4` in the
frontend and as `u8` constrained to the same values in Rust. Custom speed is
therefore not a UI-only addition: the clip type, edit validation, time mapping,
Tauri command payload, native validation, and AVFoundation duration calculation
must all accept the same numeric contract.

The recommended design keeps the fast 1x/2x/4x toolbar presets and adds a
right-click clip-properties modal whose only field is **Speed multiplier**. The
modal should edit the clip that was right-clicked, validate before committing,
and create one undoable edit only when Apply is pressed. Store the multiplier as
a TypeScript `number` and Rust `f64`, with centralized range/precision rules and
explicit microsecond rounding at every duration or time-mapping boundary.

One product choice remains unresolved: the allowed multiplier range and decimal
precision. That choice is recorded under **Needs input** because it determines
validation, preview compatibility, display formatting, and future project-file
semantics.

## Current Behavior

### Clip model and edit state

- `src/domain/types.ts:1-8` defines `SPEEDS = [1, 2, 4]`, derives the union type
  `Speed`, and stores that type on every `Clip`.
- `src/domain/clips.ts:24-55` rejects any clip speed outside the fixed set.
  `setSelectedClipSpeed` repeats the same restriction at lines 91-100. Speed
  changes already return immutable state, so `useEditorState` records them in
  the existing bounded undo/redo history (`src/hooks/useEditorState.ts:19-28`).
- Splitting copies the source clip, including its speed, to both resulting clips
  (`src/domain/clips.ts:62-80`). `hasEdits` correctly treats any non-1x speed as
  an edit (`src/domain/clips.ts:102-108`). These behaviors should remain.

### Timeline and controls

- `src/components/EditToolbar.tsx:13-25` renders the three values as a segmented
  control for the selected clip. The task says custom values should be available
  "as well," so these presets should remain rather than being replaced by a
  slower modal-only workflow.
- `src/components/TimelineClip.tsx:12-23` is a button with click-to-select, an
  accessible label, a tooltip, and an inline speed badge. It has no context-menu
  handler today.
- `src/components/Timeline.tsx:31-47` owns pointer scrubbing and renders clips.
  Its `onPointerDown` currently accepts every mouse button. A secondary click
  would therefore scrub and move the playhead before `contextmenu` opens. The
  implementation needs to ignore non-primary pointer buttons for scrubbing.
- `App.tsx:17-24` already derives the selected clip, and lines 113-122 connect
  the toolbar and timeline. App-level state is the natural owner for the open
  modal and its target clip ID; the dialog itself should own only the draft input
  and validation message.
- The only existing modal, `src/components/ExportDialog.tsx`, uses the shared
  `.dialog-backdrop` plus an accessible `role="dialog"`. A dedicated speed dialog
  can follow that visual convention, but should also autofocus/select the number
  input, submit on Enter, close on Escape/Cancel, and return focus to the invoking
  clip where practical.

### Time mapping and preview

- `src/domain/time.ts:10-15` computes each output duration with
  `Math.round(sourceDuration / speed)`. This already works for decimal speeds.
- `outputToSource` calculates `sourceStartUs + within * speed` without rounding
  (`src/domain/time.ts:18-38`). Fixed integer speeds kept that value integral.
  A value such as 1.5x can produce a fractional microsecond; `splitClip` then
  rejects the mapped time because it requires a safe integer. Custom speed must
  round and clamp the mapped source time before returning it.
- `sourceToOutput` already rounds the inverse mapping (`src/domain/time.ts:41-54`).
  Tests should cover round trips and exact clip boundaries at a fractional rate
  so the two mapping directions continue to agree within one microsecond.
- `src/hooks/useEditedPlayback.ts:7-8` writes the clip multiplier directly to
  `HTMLMediaElement.playbackRate`. The HTML standard allows the user agent to
  reject unsupported values with `NotSupportedError`, and it also permits audio
  to be muted when a rate is too high or low to be useful. It does not define a
  universal supported range ([HTML media element playback rate](https://html.spec.whatwg.org/multipage/media.html#dom-media-playbackrate)).
  `applyPlaybackRate` currently assumes assignment cannot fail, so the final
  chosen range must be exercised in the packaged WKWebView app. Any assignment
  failure should be handled rather than breaking seek/play synchronization.

### Native validation and export

- `src-tauri/src/media/model.rs:9-16` deserializes `ClipInput.speed` as `u8`.
  JSON integer values from the existing frontend also deserialize as `f64`, so
  changing this field to `f64` remains compatible with current in-memory command
  payloads.
- `src-tauri/src/media/validate.rs:8-42` is the authoritative trust boundary.
  It repeats the fixed speed set and computes output duration with integer
  division. It must reject non-finite, out-of-range, and over-precision values,
  then round each positive `sourceDuration / speed` using the same rule as
  TypeScript before checked addition.
- `src-tauri/src/media/export.rs:92-132` inserts each source range, computes its
  target duration, and scales the video and optional audio tracks. Apple's API
  presents a scaled segment at `source.duration / target.duration`, so a decimal
  multiplier is naturally represented by a rounded target `CMTime`; the
  composition structure does not need to change
  ([`scaleTimeRange(_:toDuration:)`](https://developer.apple.com/documentation/avfoundation/avmutablecomposition/scaletimerange%28_%3Atoduration%3A%29)).
- The export session already selects the spectral audio time-pitch algorithm
  (`src-tauri/src/media/export.rs:151-158`). Apple documents that algorithm as
  supporting variable rates from `1/32` through `32`, which is a useful native
  upper bound but does not by itself guarantee equivalent live-preview behavior
  in every supported macOS webview
  ([spectral time-pitch algorithm](https://developer.apple.com/documentation/avfoundation/avaudiotimepitchalgorithm/spectral)).

## Recommended Implementation Shape

### Shared speed contract

Replace the closed union with a validated numeric value while keeping presets
separate from validity:

```ts
export const SPEED_PRESETS = [1, 2, 4] as const;
export type Speed = number;

export function isValidSpeed(value: number): value is Speed {
  // finite, within the chosen bounds, and within the chosen precision
}
```

The same constants and checks need Rust equivalents. TypeScript branding would
not survive JSON or remove the need for runtime validation, so a branded type is
not worth the extra casts here. Domain setters must refuse invalid values even
when the dialog validates them, and Rust must remain authoritative before
starting an export.

Canonicalize accepted input once, at the form-to-domain boundary. For example,
if hundredth precision is selected, round to two decimal places and then validate
the canonical value. This keeps equality checks, preset active states, badges,
undo history, and future serialized projects deterministic.

### Explicit clip targeting

The context action should carry the clicked `clip.id` through `TimelineClip` and
`Timeline` to `App`. Opening the modal should also select that clip so the
timeline outline and toolbar agree with the operation. Applying should use an
explicit `setClipSpeed(state, clipId, speed)` domain operation (with the existing
selected-clip helper optionally delegating to it), rather than depending on a
selection update having committed before the modal submit.

This avoids a stale-selection race and makes the domain operation directly
testable. Cancel, Escape, backdrop interaction if supported, and invalid submit
must not touch history. Applying the current value should return the original
state reference so `pushHistory` remains a no-op.

### Modal behavior

Use a small, centered modal consistent with the existing export dialog:

- Title such as `Clip speed` and one labeled numeric input, `Speed multiplier`,
  with an adjacent `x` unit.
- Seed the draft from the target clip each time the modal opens. Select the value
  on autofocus so replacing it is a single typing action.
- `Cancel` closes without an edit; `Apply` validates, commits one edit, and
  closes. A `<form>` gives Enter semantics without custom global shortcuts.
- Escape closes the modal. The existing App keyboard handler already ignores
  events originating in inputs, but the dialog should stop/handle Escape and
  prevent background interaction while open.
- Keep 1x/2x/4x in the toolbar. When a custom value is active, no preset button
  is pressed; the timeline badge and the reopened modal show the formatted
  custom value.
- Handle `onContextMenu` with `preventDefault` and `stopPropagation`. Separately,
  filter `Timeline` scrubbing to `event.button === 0` so right-click does not
  reposition playback.

### Numeric consistency

Use rounded integer microseconds everywhere outside the speed multiplier itself:

```text
clip output duration = round((sourceEndUs - sourceStartUs) / speed)
mapped source time   = round(sourceStartUs + withinOutputUs * speed)
```

Clamp mapped values to the clip bounds after rounding. Rust should use the same
positive-number rounding rule before constructing `CMTime` and advancing the
composition cursor. This preserves current integer-microsecond invariants and
prevents frontend timeline duration, preview mapping, and native export duration
from drifting apart.

## Alternatives Considered

### Keep `u8` and accept any integer

This is the smallest backend change and supports values such as 3x or 8x. It
does not support common custom multipliers such as 1.25x or 1.5x and makes the
meaning of a numeric multiplier input unnecessarily surprising. It is not
recommended unless product intent explicitly excludes fractional values.

### Store a floating-point multiplier end to end

This is recommended. JavaScript already uses doubles, JSON represents the field
as a number, Rust `f64` accepts existing integer payloads, and AVFoundation needs
only a target duration derived from the multiplier. Bounded precision plus
explicit rounding avoids meaningful drift without changing the command schema.

### Store fixed-point hundredths or a rational pair

An integer fixed-point value or numerator/denominator would make arithmetic and
serialization exact. It would also require a schema change (`speedHundredths` or
a compound value), conversion throughout preview code, and migration logic for
future saved projects. For short, session-only edits at microsecond resolution,
this complexity provides no practical benefit over a canonical bounded `f64`.

### Put a free-form value into the existing toolbar

Adding an inline input or a fourth segmented-control item would reduce modal
state, but it conflicts with the explicit right-click-modal requirement and
crowds the fixed-height timeline toolbar. The toolbar should remain optimized
for presets; the modal is the extensible clip-properties surface for future
options.

## Compatibility and Migration

- The current app is session-only, so there is no persisted project format to
  migrate. The neighboring save/load task should treat the chosen speed contract
  as part of its project schema and validate it on load. Existing numeric 1/2/4
  values remain valid under either `number` or `f64`.
- The native command boundary must not trust HTML number-input constraints.
  Malformed JSON types will fail deserialization; valid JSON numbers still need
  finite/range/precision checks in `validate_clips`.
- Changing speed changes clip output width and total edited duration. The
  existing layout already derives both from `clipOutputDurationUs`, so no
  separate layout state or migration is needed.
- Preview compatibility is the main runtime risk. The repository targets macOS
  13+ (`src-tauri/tauri.conf.json:38-40`), while Playwright currently runs its
  default Chromium project (`playwright.config.ts`). Verification must include
  the packaged Tauri WKWebView with the selected minimum and maximum custom
  values, audio on and off, and confirmation that the effective rate is applied.
- Extreme acceleration can make very short clip output durations. With the
  existing 10,000-microsecond minimum source clip and a bounded maximum speed,
  rounded output remains positive. Validation should nevertheless assert a
  positive target duration before constructing `CMTime`.

## Testing Strategy

### TypeScript domain tests

- Accept representative fractional custom values and reject NaN, infinity,
  values outside the selected range, and values beyond the selected precision.
- Verify setting an explicit clip, same-value no-op behavior, split inheritance,
  undo/redo, and redo invalidation after a custom speed edit.
- Verify output duration and both mapping directions for a non-divisible source
  duration at a fractional multiplier, including exact clip boundaries and a
  valid integer source time that can be split.

### Component and app tests

- Right-click a non-selected clip, assert it becomes selected, and assert the
  modal is initialized from that clip.
- Validate Cancel, Escape, Enter/Apply, invalid input feedback, autofocus, and
  reopening with the saved value.
- Assert right-click does not seek, applying creates one undoable edit, preset
  buttons remain usable, and custom speed is reflected in the clip accessible
  label/title/badge.
- Add a fractional-rate playback-hook test so `playbackRate` assignment and
  output playhead synchronization are covered beyond 4x.

### Rust and native tests

- Change validation fixtures to `f64`; cover fractional acceptance, range and
  precision rejection, non-finite values constructed directly in Rust, rounded
  duration agreement, and positive target duration.
- Export a deterministic video/audio fixture at a representative fractional
  multiplier such as 1.5x and compare the inspected duration to the frontend
  model within the existing media tolerance.
- Keep the existing cancellation and cleanup coverage.

### End-to-end checks

- Extend the browser test to invoke the real context menu, apply a fractional
  value, check the clip label/geometry, play it, and inspect `playbackRate`.
- Run the same core workflow in the packaged Tauri app at the agreed range
  boundaries. Browser Playwright coverage alone cannot establish WKWebView rate
  support or native exported audio behavior.

The current baseline is clean: `pnpm test` passes 14 tests, `cargo test
--manifest-path src-tauri/Cargo.toml` passes 6 tests including the macOS
AVFoundation integration, `pnpm test:e2e` passes 2 tests, and `pnpm build`
succeeds.

## Design Decisions

### Decisions made

#### Keep 1x/2x/4x as presets and add the context modal

Rationale: "as well" indicates that custom input supplements the efficient
existing actions. The modal satisfies the explicit interaction request without
making common values slower to apply.

Implementation consequence: retain a preset array for `EditToolbar`, add a
right-click callback through the timeline, and render a dedicated speed dialog
from `App`.

#### Represent speed as a validated numeric multiplier

Rationale: fractional multipliers are the expected capability of a custom
multiplier, and both browser playback and AVFoundation duration scaling consume
numeric rates naturally.

Implementation consequence: change TypeScript `Speed` to `number` and Rust
`ClipInput.speed` to `f64`; enforce identical runtime constraints on both sides.

#### Target the context-clicked clip explicitly

Rationale: a clip-properties action should not depend on asynchronous selection
state, and right-clicking a different clip must edit exactly that clip.

Implementation consequence: carry the clip ID to the modal, select it for visual
consistency, and use an ID-based domain edit when applying.

#### Preserve integer microseconds through explicit rounding

Rationale: decimal multiplication otherwise produces fractional source times
that violate the existing split invariant, while mismatched frontend/native
rounding would desynchronize preview, timeline width, and exported duration.

Implementation consequence: round and clamp output durations and mapped source
times consistently in TypeScript and Rust before using or accumulating them.

#### Keep validation at domain and native boundaries

Rationale: form constraints provide feedback but can be bypassed, and export is
the trusted boundary for frontend-provided clip data.

Implementation consequence: centralize frontend helpers, reject invalid edits
without history changes, and repeat authoritative finite/range/precision checks
in Rust.

#### Do not let context-click scrub the timeline

Rationale: opening clip properties should not silently change playback position.
The current track pointer handler runs before the context-menu event.

Implementation consequence: ignore non-primary pointer buttons in the timeline
scrub handler in addition to preventing the native context menu on the clip.

### Needs input

1. **What range and precision should the custom multiplier allow?** The main
   alternatives are (a) acceleration-only 1.00x-4.00x, preserving the current
   proven maximum; (b) acceleration-only 1.00x-32.00x; or (c) a range below 1x
   as well, adding slow motion beyond the stated speedup request. Precision could
   be integer-only, tenths, hundredths, or unrestricted decimals.
   **Recommendation:** allow 1.00x through 32.00x inclusive in 0.01 increments.
   This covers conventional fractional and high-speed values, stays within the
   documented range of AVFoundation's existing spectral audio algorithm, and
   gives deterministic formatting/serialization. The implementation must verify
   both boundaries in the packaged macOS webview; if reliable preview cannot be
   established across macOS 13+, cap the product range at the highest verified
   value rather than allowing export and preview to disagree.

   Answer: recommendation looks good
