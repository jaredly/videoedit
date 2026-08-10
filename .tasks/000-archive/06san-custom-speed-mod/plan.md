# Plan: Custom Clip Speed Multiplier

## Objective

Allow each timeline clip to use a custom acceleration multiplier while retaining
the existing 1x/2x/4x preset buttons. Right-clicking a clip must select that clip
and open a modal whose only editable option is **Speed multiplier**. Applying a
valid value must update timeline geometry, edited preview, undo/redo state, and
native export consistently without moving the playhead as a side effect of the
right-click.

The target product contract is acceleration-only `1.00x` through `32.00x`,
inclusive, in `0.01` increments. The research-approved recommendation makes the
shipped maximum conditional on reliable packaged-webview preview, so Phase 1
must lower it to the highest verified value if 32x fails that gate. Integer
microseconds remain the time unit; every duration and time-mapping conversion
must round consistently in TypeScript and Rust.

## Planning Inputs

- The inline research answer accepts the recommended `1.00x-32.00x` target,
  `0.01` precision, and the recommendation's packaged-preview compatibility
  gate.
- Existing 1x/2x/4x buttons remain preset shortcuts; custom speed supplements
  rather than replaces them.
- Custom speed is an undoable clip edit. Opening, cancelling, or submitting the
  current value must not create a history entry.
- The context-clicked clip is the operation target even if another clip was
  selected when the menu event began.
- Frontend validation is for ergonomics; Rust validation remains authoritative
  before export.
- The current baseline passes frontend unit tests, Rust tests including native
  export, browser end-to-end tests, and the production frontend build.

## Phase 1: Establish the Frontend Speed and Time Contract

### Files and modules

- Add `src/domain/speed.ts` for speed presets, bounds, step/precision,
  validation, canonicalization, and display formatting.
- Update `src/domain/types.ts`, `src/domain/clips.ts`, and `src/domain/time.ts`.
- Update `src/hooks/useEditorState.ts` and `src/hooks/useEditedPlayback.ts`.
- Extend `src/domain/clips.test.ts` and
  `src/hooks/useEditedPlayback.test.tsx`.

### Work

1. Change `Speed` from the closed `1 | 2 | 4` union to a numeric multiplier.
   Move `[1, 2, 4]` into a clearly named preset constant so toolbar choices are
   not confused with the full valid domain.
2. Define one frontend contract for minimum `1`, maximum `32`, step `0.01`, and
   at most two decimal places. Validate a parsed value before canonicalizing it
   to hundredth precision; do not silently accept a value such as `1.234x` by
   rounding it into range.
3. Add a formatter that emits at most two decimal places without unnecessary
   trailing zeroes, preserving existing labels such as `1x` and rendering
   custom labels such as `1.25x` deterministically.
4. Replace repeated fixed-set checks in edit-state validation with the shared
   speed validator.
5. Add `setClipSpeed(state, clipId, speed)` as the explicit domain operation.
   It must return the original state for an invalid speed, missing clip, or
   unchanged value. Keep selected-clip preset behavior by delegating through
   the explicit operation.
6. Preserve integer-microsecond invariants for decimal rates: compute output
   duration with `round(sourceDuration / speed)`, and round then clamp
   output-to-source mapped time to the active clip bounds. Ensure mapped times
   remain safe integers so splitting at a playhead inside a custom-speed clip
   still works.
7. Expose an ID-based speed edit from `useEditorState` while retaining the
   selected-clip callback used by preset buttons. Both paths must use the same
   history mechanism.
8. Make playback-rate assignment tolerate an unsupported browser value without
   throwing out of seek/synchronization callbacks. Pause and leave playback in
   a coherent state if the effective rate cannot be applied; do not silently
   claim a different preview rate.

### Error cases

- Empty input, NaN, infinity, less than 1, greater than 32, more than two decimal
  places, values not aligned to `0.01`, missing clip ID, and same-value edits.
- Fractional mapped microseconds, rounding at a clip boundary, a custom-speed
  clip too short to split at the mapped position, and a playback-rate setter
  that rejects the requested value.

### Tests and validation

- Test representative values `1`, `1.01`, `1.25`, `4`, and `32`, plus all
  invalid categories and stable formatting.
- Test explicit clip targeting independently of selection, invalid/no-op
  identity preservation, split inheritance, and undo/redo behavior.
- Add fractional duration and bidirectional mapping cases with non-divisible
  source durations. Assert exact boundary ownership and integer mapped times.
- Update the playback-hook test to apply a fractional rate and add a rejected
  assignment case that leaves playback state coherent.
- Run `pnpm test` and `pnpm build` before changing the command payload.

### Exit gate

Exercise 1x and 32x assignment against the checked-in video fixture in the
actual Tauri WKWebView on the minimum supported macOS environment available.
If 32x preview is not reliable, lower the shared maximum to the highest verified
hundredth value before building the modal and record the compatibility result in
the task implementation log; do not ship a range whose export and preview
behavior disagree.

## Phase 2: Update Native Validation and Fractional Export

### Files and modules

- Update `src-tauri/src/media/model.rs` and
  `src-tauri/src/media/validate.rs`.
- Update `src-tauri/src/media/export.rs` and any `ClipInput` fixtures in
  `src-tauri/src/commands/media.rs`.
- Extend the existing Rust validation and AVFoundation export tests in those
  modules.

### Work

1. Change `ClipInput.speed` from `u8` to `f64`. Keep the serialized camel-case
   field name `speed`, so existing integer JSON payloads remain valid numbers.
2. Mirror the accepted frontend contract in Rust: finite, inclusive range,
   hundredth-step alignment with an appropriate floating-point tolerance, and
   positive output duration.
3. Extract one native helper for `round(source_duration_us / speed)` and use it
   in both `validate_clips` and the AVFoundation export loop. Check conversion,
   accumulation overflow, and a nonzero target duration before creating
   `CMTime` values.
4. Scale inserted video and optional audio ranges whenever the rounded target
   duration differs from the source duration. Advance the composition cursor
   with the same rounded duration returned by validation so native output agrees
   with frontend timeline calculations.
5. Preserve the current spectral audio time-pitch algorithm, output format,
   cancellation, temporary-file cleanup, and progress behavior.

### Error cases

- Directly constructed Rust values containing NaN or infinity, values outside
  the accepted range, over-precision values, zero rounded duration, duration
  conversion/accumulation overflow, and malformed command payload types.
- Fractional scaling with video only, with audio, and in a mixed-rate clip list.

### Tests and validation

- Convert validation fixtures to `f64` and add boundary, fractional, non-finite,
  precision, rounding, positive-duration, and overflow cases.
- Add a mixed-speed validation case whose expected total requires per-clip
  rounding rather than integer truncation.
- Export the deterministic audio fixture at `1.5x` and verify retained audio and
  inspected duration within the existing tolerance. Keep the existing video,
  cancellation, and cleanup assertions.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`,
  `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`,
  and `cargo test --manifest-path src-tauri/Cargo.toml`.

## Phase 3: Add the Right-Click Clip Speed Modal

### Files and modules

- Add `src/components/ClipSpeedDialog.tsx` and a focused component test if the
  interaction is clearer to test independently.
- Update `src/components/TimelineClip.tsx`, `src/components/Timeline.tsx`,
  `src/components/EditToolbar.tsx`, `src/App.tsx`, and `src/styles.css`.
- Extend `src/App.test.tsx`.

### Work

1. Add an `onContextMenu` path from `TimelineClip` through `Timeline` to `App`.
   Prevent the native context menu and event propagation, pass the clicked clip
   ID explicitly, and select the target clip when opening the dialog.
2. Restrict timeline scrubbing to primary-button pointer-down events. A
   secondary click must not seek, capture the pointer, or start a scrub before
   the modal opens.
3. Store the open dialog's target clip ID in `App` and derive the current clip
   from editor state. Close safely if the target disappears because of a state
   reset, deletion, or source replacement.
4. Build a compact modal consistent with the existing editor styling. It must
   contain a `Clip speed` title, one numeric field labeled `Speed multiplier`,
   an `x` unit, and `Cancel`/`Apply` commands. Configure the input with the
   accepted min/max/step but use shared domain validation for the actual submit.
5. Seed the draft from the target clip on every open, autofocus and select the
   value, submit on Enter, close without editing on Cancel or Escape, prevent
   interaction with the editor behind the modal, and restore focus to the
   invoking clip where possible.
6. Show concise inline validation for empty or invalid values and keep the
   dialog open. Apply only a valid canonical value through the ID-based editor
   operation, then close.
7. Keep the existing segmented presets enabled for the selected clip. A custom
   value leaves all preset buttons unpressed, while the timeline accessible
   label, tooltip, badge, and reopened modal use the shared formatter.
8. Add modal dimensions and responsive constraints that fit the supported
   `900x620` minimum window without overlapping the timeline or export dialog.
   Do not refactor the existing export dialog or create a generalized modal
   framework solely for this task.

### Error cases

- Right-clicking a non-selected clip, repeated opens, target deletion/reset,
  invalid submit, unchanged submit, Escape while the input owns focus, keyboard
  shortcuts while the modal is open, and focus restoration after the invoking
  clip no longer exists.
- Very narrow/short clips whose speed badge truncates, a 32x clip whose width is
  small, and custom labels with two decimal places.

### Tests and validation

- In app/component tests, right-click a non-selected clip and assert selection,
  dialog target/value, no playhead movement, and no native browser menu effect.
- Cover autofocus, Enter/Apply, Cancel, Escape, inline invalid feedback,
  same-value no-op, reopening, and focus restoration.
- Apply `1.25x`, assert formatted clip UI and shortened timeline geometry, then
  exercise undo/redo and a preset change back to 2x.
- Verify background split/delete/space shortcuts do not fire while the modal
  input is active.
- Run `pnpm test` and `pnpm build`.

## Phase 4: Complete End-to-End Coverage and Documentation

### Files and modules

- Update `tests/e2e/editor.spec.ts` and add/update macOS snapshots under
  `tests/e2e/editor.spec.ts-snapshots/` only where the asserted UI changes.
- Update `README.md` to describe preset and custom per-clip acceleration.
- Record verification and any range adjustment in the task's later
  `implementation-log.md`; do not create that log during planning.

### Work

1. Extend the demo edit workflow to open the real clip context menu, apply a
   fractional value, assert its label and output-width change, start playback,
   and verify the effective `playbackRate`.
2. Add a visual assertion for the open speed dialog at the minimum editor size.
   Verify input text, labels, buttons, clip badges, and the playhead do not
   overlap at minimum and normal desktop sizes.
3. Run a packaged Tauri smoke test with an audio fixture at representative
   fractional speed and at both accepted boundaries. Confirm preview rate,
   timeline duration, undo/redo, export completion, retained audio, and exported
   duration agree.
4. Update the README capability summary from fixed 1x/2x/4x speed to preset plus
   custom per-clip speedup, while retaining the documented macOS/session-only
   constraints.

### Error cases

- Browser context-menu event differences, screenshot changes caused by the
  modal, high-rate preview muting or rejection, packaged WKWebView behavior that
  differs from Chromium, and native export duration that differs from the
  frontend by more than the existing media tolerance.

### Validation

- `pnpm test`
- `pnpm build`
- `pnpm test:e2e`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Packaged Tauri WKWebView smoke test on macOS with 1x, 1.25x, and 32x, or the
  documented highest verified maximum if the Phase 1 exit gate lowers it

## Out of Scope

- Slow motion below 1x, reverse playback, zero speed, values above 32x, or more
  than two decimal places.
- Removing or redesigning the 1x/2x/4x preset control.
- Speed ramps or keyframes within one clip, dynamic rate changes, transitions,
  or any clip property other than a constant speed multiplier.
- A general context menu, additional clip-properties fields, touch long-press
  behavior, or a generalized modal component framework.
- Project save/load, project-format versioning, migration, relinking, or changes
  to the separate save/load task.
- Changes to AVFoundation export format, quality preset, audio pitch algorithm,
  preview proxy generation, or platform support.

## Completion Criteria

1. Right-clicking any timeline clip selects that exact clip and opens the speed
   modal without seeking or changing history.
2. The modal accepts canonical values from `1.00x` through the shipped maximum
   in `0.01` increments (target `32.00x`, lowered only by the Phase 1 exit gate),
   rejects all other input with inline feedback, and supports autofocus, Enter,
   Escape, Cancel, Apply, and sensible focus restoration.
3. Applying a custom value creates exactly one undoable edit; cancelling,
   applying the current value, or submitting invalid input creates none.
4. Preset buttons remain functional, and custom speed is reflected consistently
   in clip labels, timeline width, total output duration, preview playback, and
   the native export payload.
5. Frontend and Rust validation enforce the same speed contract, and both sides
   round per-clip durations and mapped times consistently to integer
   microseconds.
6. A fractional-speed AVFoundation export retains audio and has the expected
   inspected duration; cancellation and cleanup behavior remain intact.
7. Unit, native, build, and browser end-to-end checks pass; minimum-size visual
   checks show no overlap; packaged WKWebView verification confirms the shipped
   maximum preview rate.
8. README documentation accurately describes preset and custom per-clip
   acceleration, with unrelated application behavior unchanged.
