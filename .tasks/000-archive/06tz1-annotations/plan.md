# Plan: Automatic Speed and Source-Time Annotation

## Goal

Add one optional project-level annotation that displays the active clip speed and
cumulative retained source time, for example `1.25x | 00:08`. The annotation is
configured through an accessible modal, rendered over the exact video rectangle
in preview, saved in `.videoedit` projects, included in undo/redo and dirty-state
tracking, and burned into annotated exports with Core Text/Core Animation.

Implementation is complete when preview and export agree on label timing, font,
color, boldness, source-pixel size, one of nine positions, and edge margin;
deleted source gaps never advance the displayed time; old version 1 projects
load without an annotation; and projects without an annotation retain the
current export path and behavior.

## Implementation Principles

- Model the feature as one nullable `AnnotationSettings` value in durable edit
  state. `null` means there is no annotation; do not add a general title track or
  retain hidden disabled settings.
- Define source time as cumulative duration through retained source ranges before
  speedup. Keep all mapping and cue arithmetic in integer microseconds, with exact
  output boundaries belonging to the following clip as they do today.
- Use one shared data and validation contract with separate render adapters:
  React for preview and Core Text/Core Animation for native export.
- Store font size and margin as integer pixels in the oriented output space.
  Scale them uniformly for preview and use them directly in native render
  coordinates.
- Treat installed fonts as machine-dependent. Load projects with a missing font
  so they can be repaired, but never silently substitute a font during export.
- Keep the unannotated AVFoundation export path unchanged. Do not construct or
  attach a video composition unless annotation settings are present.
- Preserve the strict version 1 project schema. Read versions 1 and 2 explicitly,
  migrate v1 to `annotation: null`, and write all new saves as strict version 2.
- Keep preview proxies source-only. Annotation changes must not regenerate or
  modify proxy media.

## Phase 1: Define Shared Annotation and Time Semantics

### Files and modules

- Update `src/domain/types.ts` with `AnnotationPosition`,
  `AnnotationSettings`, `AnnotationFontOption`, and the nullable annotation on
  `EditState`.
- Add `src/domain/annotation.ts` for defaults, canonicalization, validation,
  label/cue construction, and source-pixel preview geometry.
- Update `src/domain/time.ts` so mapped output positions include cumulative
  retained source time without changing existing source/output behavior.
- Update `src/domain/clips.ts` and `src/hooks/useEditorState.ts` for annotation
  initialization and immutable add/edit/remove operations.
- Add focused TypeScript tests in `src/domain/annotation.test.ts` and extend
  `src/domain/clips.test.ts`, `src/domain/history.test.ts`, and time-mapping
  coverage.
- Add matching serializable annotation types to
  `src-tauri/src/media/model.rs`; add a focused
  `src-tauri/src/media/annotation.rs` and expose it from
  `src-tauri/src/media/mod.rs` for native validation, labels, and cues.
- Extend Rust unit tests beside `annotation.rs` and `validate.rs`.

### Work

1. Define the nine stable position values: `top-left`, `top-center`,
   `top-right`, `left-center`, `center`, `right-center`, `bottom-left`,
   `bottom-center`, and `bottom-right`.
2. Define `AnnotationSettings` with `fontFamily`, integer `fontSizePx`, canonical
   lowercase `#rrggbb` color, `bold`, `position`, and integer `marginPx`. Seed
   new annotations from resolution-relative defaults, but return explicit pixel
   values for storage.
3. Validate the frontend draft and native payload independently. Require a
   trimmed, nonempty, length-bounded family; font size from 8 through 512;
   exact RGB syntax; a known position; and a nonnegative margin no greater than
   half the smaller oriented media dimension. Reject fractional, unsafe,
   malformed, or dimension-incompatible values.
4. Extend `MappedTime` with `retainedTimeUs`. While walking clips, maintain both
   the output cursor and the sum of prior retained source durations; preserve
   the existing rounded source mapping and following-clip boundary ownership.
5. Format retained whole seconds as `MM:SS` below one hour and `H:MM:SS` at or
   above one hour, with an expanding hour field. Build labels with the existing
   `formatSpeed` rules so preview text remains consistent with timeline labels.
6. Generate discrete native-style cues at output zero, every clip output start,
   and every whole retained-source-second boundary strictly inside a clip.
   Deduplicate a whole-second event that coincides with a clip boundary, require
   monotonic safe-integer cue times, and handle a final partial second without a
   spurious event.
7. Implement matching Rust label and cue logic from validated `ClipInput`
   values. Do not send frontend-generated strings or timing arrays to the native
   export boundary.
8. Add pure position/layout helpers that define the horizontal alignment,
   affected margin axes, preview scale, and bounded one-line text region used by
   both component tests and the native adapter specification.
9. Initialize raw/restored editor state with an explicit annotation value and
   make set/remove operations return the original object for invalid or no-op
   edits so history receives exactly one entry only for a real change.

### Error cases

- Empty clips, non-finite or unsafe output time, requested time before zero or
  after the timeline, exact clip/final boundaries, deleted gaps, fractional
  speeds, cue-time overflow, duplicate/non-monotonic events, and timelines over
  100 hours.
- Empty/oversized font names, unsupported position strings, uppercase or
  shorthand/malformed colors, non-Boolean bold values, fractional/negative/
  oversized size and margin, and center positioning with an irrelevant margin.
- Annotation operations against no editor, no-op Apply, removing an absent
  annotation, and undo/redo branching after annotation changes.

### Tests and validation

- Use identical TypeScript and Rust golden cases for retained time, labels, and
  cues across deleted ranges, mixed fractional speeds, exact boundaries, an
  empty timeline, a coincident clip/second boundary, and a final partial second.
- Test `00:59`, `01:00`, `59:59`, `1:00:00`, and expanding hour output.
- Test every validation boundary and all nine position/margin mappings at
  landscape and portrait dimensions.
- Verify add, edit, remove, no-op, undo, redo, and redo invalidation in editor
  history before adding UI or native graphics.
- Run `pnpm test` and focused Rust annotation/validation tests.

### Exit gate

Do not build renderers until TypeScript and Rust produce the same labels and cue
times for the shared golden cases.

## Phase 2: Prove System Fonts and the Native Annotation Renderer

### Files and modules

- Update `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` with the narrow
  `objc2-av-foundation` video-composition features and direct 0.3.x Core Text,
  Core Graphics, and QuartzCore bindings required by the implementation.
- Complete `src-tauri/src/media/annotation.rs` with Core Text discovery/font
  resolution and Core Animation layer construction.
- Refactor `src-tauri/src/media/export.rs` so its existing composition builder
  can optionally attach the annotation renderer while preserving the null path.
- Add `list_annotation_fonts` in `src-tauri/src/commands/media.rs` and register it
  in `src-tauri/src/lib.rs`.
- Extend `src-tauri/tests/fixtures/generate.swift` and its README with a
  deterministic portrait/preferred-transform fixture and any compact native
  stress fixture needed for the renderer gate.
- Extend native export/integration tests in `src-tauri/src/media/export.rs` or a
  focused macOS-gated integration-test module.

### Work

1. Enumerate visible installed family names with
   `CTFontManagerCopyAvailableFontFamilyNames`, preserve the UI-sorted order,
   remove duplicates, and return `{ family, supportsBold }` records. Probe bold
   support with `CTFontCreateCopyWithSymbolicTraits`; keep Core Text ownership
   and `unsafe` calls inside the native module.
2. Resolve the selected regular/bold `CTFont` again at export time. Reject a
   missing family, failed regular resolution, or requested bold trait without a
   matching face. Native enumeration failure is an actionable command error;
   preset fallback belongs to the frontend chooser and does not weaken export
   validation.
3. Keep the current clip insertion, time scaling, preferred transform, audio
   pitch, progress, cancellation, temporary output, and atomic installation
   behavior in `export_media`.
4. For an annotated export, create an `AVMutableVideoComposition` from the
   completed `AVMutableComposition` properties so spatial transforms,
   instructions, frame duration, and oriented render size are retained. Treat a
   zero/invalid frame duration or render size as a native failure.
5. Build an oriented parent `CALayer`, the required video layer, and one
   `CATextLayer` above it. Configure the resolved `CTFont`, source-pixel size,
   RGB color, horizontal alignment, bounded one-line region, content scale,
   geometry direction, and the fixed dark shadow shared with preview.
6. Animate the text layer's `string` using the validated cues in one discrete
   `CAKeyframeAnimation`. Use normalized key times with an explicit final `1.0`
   endpoint, `AVCoreAnimationBeginTimeAtZero`, and retained final state.
7. Attach `AVVideoCompositionCoreAnimationTool` with the video/parent layers and
   set the video composition on the export session only for the annotated path.
   Retain fonts, layers, animations, and the animation tool through native export
   completion.
8. Clamp the text region to render bounds. A long hour field or large valid font
   must truncate or reduce within the one-line region rather than draw beyond
   the frame.
9. Keep an explicit null branch that does not resolve fonts, generate cues,
   create layers, or set `session.videoComposition`.

### Error cases

- Core Text enumeration/resolution failures, an installed family disappearing
  between modal use and export, unsupported bold, invalid colors/geometry,
  empty annotated timelines, cue overflow, and layer/animation creation failure.
- Video-composition property creation failure, unsupported composition on the
  export session, invalid orientation/render size, cancellation during setup or
  encoding, encoder failure, and temporary-file cleanup with a prior destination.
- Portrait transforms, video-only and audio media, ordinary SDR color, and the
  current documented lack of HDR guarantees.

### Tests and validation

- Verify native font enumeration returns at least one resolvable visible family
  and that reported bold support agrees with trait resolution.
- Export the solid-color fixture with a deterministic installed family, color,
  and position; sample frames on both sides of a speed/timestamp transition and
  assert changed annotation pixels occur only inside the expected region.
- Repeat with audio and assert audio presence and expected duration. Repeat with
  the portrait/preferred-transform fixture and assert oriented dimensions and
  edge placement.
- Preserve existing unannotated export duration, audio, cancellation, cleanup,
  and destination-safety tests, demonstrating that the null branch is isolated.
- Stress cue construction and layer attachment with a synthetic multi-hour
  timeline, then run a native annotated-export stress case representative of
  that cue volume and record an explicit practical pass/fail threshold in the
  test or implementation log used by the later implementation stage.
- Run Rust format, clippy, focused unit tests, and macOS native export tests.

### Exit gate

Do not wire persistence or UI to Core Animation until annotated fixture export
preserves timing, orientation, audio, cleanup, and bounded pixel placement. If
the multi-hour keyframe case is impractical, stop and revise the compositor
design rather than lowering timestamp precision silently.

## Phase 3: Persist Annotation State and Preserve Editor Transactions

### Files and modules

- Update `src-tauri/src/media/project.rs` with strict version 1 dispatch and a
  strict version 2 document whose `timeline.annotation` is nullable.
- Update `src-tauri/src/commands/project.rs` and
  `src-tauri/src/media/model.rs` so load/save payloads carry annotation settings.
- Update `src/domain/types.ts`, `src/domain/clips.ts`,
  `src/hooks/useEditorState.ts`, `src/hooks/useMediaSession.ts`,
  `src/media/client.ts`, and their tests for persistent edit snapshots.
- Update `src/App.tsx` and `src/App.test.tsx` only for the state/payload wiring in
  this phase; defer the annotation modal and overlay presentation to Phase 4.

### Work

1. Preserve the existing strict v1 structs and parse envelope. Add strict v2
   structs containing `timeline.annotation`, dispatch each supported version
   explicitly, map v1 to `annotation: null`, and serialize every new save as
   version 2 even when annotation is null.
2. Validate schema-independent annotation fields while parsing. After project
   source inspection supplies oriented width/height, validate dimension-dependent
   margin constraints before committing registry/frontend state. Do not reject a
   load solely because its font is not installed on the current machine.
3. Extend `ProjectData`, `LoadedProject`, `save_project`, `prepare_project`, and
   `write_project_for_record` with the optional annotation. Preserve transactional
   load, source fingerprint checks, atomic replacement, save guards, and exact
   asset authorization.
4. Replace `persistentClipSnapshot` and `savedClipSnapshot` with a stable
   persistent edit signature containing ordered clips plus annotation. Continue
   to exclude selection, playhead, preview/export state, media identity, and
   history.
5. Make raw media start with `annotation: null`; restore loaded annotation with a
   fresh history; and expose one editor operation for Apply/Remove so each real
   change creates one history entry.
6. Include annotation in dirty-state comparison, unsaved replacement prompts,
   the exact submitted save snapshot, and late-save handling. An annotation edit
   made during an in-flight save must remain dirty after that save completes.
7. Extend the native and demo `MediaClient` load/save models. Clone annotation
   values in the in-memory demo so saved and live state cannot alias.

### Error cases

- Unsupported versions, unknown/missing v2 fields, malformed nullable values,
  invalid settings, and a dimension-incompatible margin after source inspection.
- v1 projects with empty or populated clips, v2 projects with null or populated
  annotation, empty timelines that still retain settings, and saved fonts that
  are currently missing.
- Add/edit/remove followed by undo/redo; selection-only changes; cancelling a
  save/load; edits during save; duplicate saves; and late completion after media
  replacement.

### Tests and validation

- Add Rust fixtures/tests proving strict v1 migration to null, deterministic v2
  serialization, v2 round trips, unknown-field rejection, and preservation of
  the prior project on failed writes.
- Extend frontend domain/hook tests for persistent signature equality, clean/
  dirty transitions, annotation history, fresh restoration, and save races.
- Assert native and demo save/export payloads contain exact current settings and
  that loading v1/v2 resets playback/history without changing preview behavior.
- Run `pnpm test`, `pnpm build`, and the complete Rust test suite.

### Exit gate

Before adding controls, tests must prove annotation state survives v2 save/load,
v1 migration, undo/redo, dirty checkpoints, and asynchronous save races.

## Phase 4: Build the Modal and Live Preview

### Files and modules

- Add `src/components/AnnotationDialog.tsx` and focused component tests.
- Add `src/components/VideoAnnotationOverlay.tsx` and geometry/component tests.
- Update `src/components/EditorToolbar.tsx`,
  `src/components/VideoPreview.tsx`, `src/App.tsx`, and `src/styles.css`.
- Update `src/media/client.ts` with cached native font discovery and a
  deterministic demo list plus enumeration-failure fallback behavior.
- Extend `src/App.test.tsx`, `src/components/VideoPreview.test.ts`, and
  `tests/e2e/editor.spec.ts`; add only intentionally changed screenshot baselines.

### Work

1. Add a Lucide captions/annotation icon to the project-level toolbar. Disable it
   without media, expose `Add annotation` or `Edit annotation` through its title
   and accessible name, and use `aria-pressed` plus the existing restrained
   active styling when settings are present.
2. Cache the installed-font request per native client. Use a deterministic demo
   list and, when enumeration fails, keep the dialog usable with a short macOS
   fallback list such as Helvetica, Menlo, and Georgia while showing the error.
3. Build a local-draft modal following `ClipSpeedDialog` focus trapping, Escape,
   Cancel, validation, and trigger-focus restoration. Include family select,
   numeric size and `px` unit, native color input plus visible swatch/value, Bold
   checkbox, a stable accessible 3x3 position picker, numeric margin and `px`
   unit, Apply, and Remove when editing.
4. Mark a missing saved family in the select rather than substituting it. Disable
   or reject Bold when the selected family does not advertise bold support, and
   keep load/error text from resizing the dialog unpredictably.
5. Disable margin for center; otherwise explain its effect through the position
   control's accessible names rather than adding instructional feature text.
6. Prevent annotation, custom-speed, export, and project-error dialogs from
   stacking. Suppress Space, split, delete, undo/redo, and save shortcuts while
   either configuration modal owns interaction; opening, cancelling, and font
   loading must not alter history.
7. In `App`, derive the current label from `playback.playheadUs`, current clips,
   and the pure mapper. Do not add a timer or derive it from raw `<video>` time.
8. Render the overlay in `VideoPreview` with the exact `videoSize` rectangle.
   Apply the uniform media-to-preview scale to font size and relevant margins;
   use the nine-position mapping, matching text alignment, one-line clipping,
   configured family/bold/color, and a fixed dark shadow.
9. Make the overlay `pointer-events: none` and presentation-only for assistive
   technology. Preserve scrubbing, direct preview, proxy preview, proxy caching,
   loading/error overlays, and resize observation.

### Error cases

- Slow/rejected font discovery, an empty list, missing saved family, unsupported
  bold, invalid typed values, no-op Apply, Remove, Escape, outside clicks, focus
  cycling, and the trigger disappearing during media replacement.
- Empty timeline, paused seek, deletion/speed boundary, playback end, direct and
  proxy sources, landscape/portrait media, letterboxing/pillarboxing, resize,
  a long hour value, and a label wider than its render region.
- Keyboard commands fired from dialog inputs/selects/buttons and export attempted
  while a configuration dialog is open.

### Tests and validation

- Component-test default Add, full-field Edit, Cancel, Escape, Remove, no-op,
  focus restoration, all validation messages, font loading/fallback, missing
  font, unsupported bold, shortcut suppression, and modal exclusivity.
- Seek/play through deleted gaps, fractional-speed clips, whole retained seconds,
  and clip boundaries; assert exact labels and no independent clock updates.
- Test video-bound overlay dimensions, source-pixel scaling, pointer pass-through,
  clipping, and all nine positions for landscape and portrait dimensions.
- Extend Playwright at 900x620 and 1180x760 for modal layout, one corner and
  center placement, live label changes, direct/proxy geometry, and v2 demo
  save/reload. Inspect screenshots for overlap, clipping, and stable controls.
- Run `pnpm test`, `pnpm build`, and `pnpm test:e2e`.

### Exit gate

The browser demo must show the same golden-case labels, maintain annotation
geometry inside the actual video rectangle at both viewport sizes, and preserve
the complete add/edit/remove/save/reload workflow before export wiring is final.

## Phase 5: Wire Annotated Export and Verify the Packaged Workflow

### Files and modules

- Update `src/media/client.ts` and `src/hooks/useExport.ts` so `startExport`
  carries `AnnotationSettings | null`.
- Update `src/App.tsx` and `src/App.test.tsx` to submit the current annotation and
  preserve dialog exclusivity/error presentation.
- Update `src-tauri/src/commands/media.rs` to deserialize and revalidate optional
  annotation settings before starting the export worker.
- Complete production integration between
  `src-tauri/src/media/annotation.rs` and `src-tauri/src/media/export.rs`.
- Update `tests/e2e/editor.spec.ts`, native integration tests/fixtures, and
  `README.md`.

### Work

1. Pass optional settings, not frontend labels or cues, through
   `MediaClient.startExport`, `useExport`, and the `start_export` Tauri command.
   Clone the submitted annotation at export start so later edits cannot mutate an
   active job.
2. Before spawning the worker, validate clips, structural settings, oriented
   dimension constraints, and font availability/bold support. Generate cues
   natively from the validated clips and reject an annotated empty timeline.
3. Route annotated jobs through the proven Core Animation adapter and null jobs
   through the unchanged path. Preserve progress monotonicity, idempotent
   cancellation, terminal-event uniqueness, old-destination preservation, and
   removal of partial files for validation/setup/encoding failures.
4. Surface missing-font and native composition failures through the existing
   export failed state with actionable text; leave the editor and project loaded
   so the user can reopen the annotation dialog and repair settings.
5. Update the README with automatic label semantics, system-font portability,
   burned-in export behavior, project v1/v2 compatibility, source-pixel sizing,
   and the existing macOS/single-source/HDR limitations.
6. Audit Tauri capabilities and dependency output. Do not add broad filesystem,
   shell, font-file, or browser local-font permissions.
7. Run a packaged workflow using direct and proxy preview: add an annotation,
   edit clips across a deletion and speed change, compare preview labels with
   sampled exported frames, save/reload, remove/undo/redo, cancel one export, and
   complete another with audio.

### Error cases

- Settings/font becoming invalid between dialog Apply, save, and export; source
  changing; an empty annotated timeline; export picker cancellation; job conflict;
  native setup failure; cancellation race; and destination install failure.
- Existing v1 project on a new machine, v2 project with a missing font, annotated
  portrait/audio media, proxy preview followed by native export, and null
  annotation after Remove/undo/redo.

### Final validation

- `pnpm test`
- `pnpm build`
- `pnpm test:e2e`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Tauri development smoke test on macOS for native font enumeration and repair of
  a saved missing-font project.
- Packaged annotated/unannotated export smoke tests, including direct/proxy
  preview, portrait orientation, audio retention, frame pixel inspection,
  cancellation, and destination preservation.
- `pnpm tauri build` or the repository's established production/universal macOS
  build command after native framework feature changes.

## Out of Scope

- Arbitrary text, multiple annotations, title/subtitle tracks, per-clip style,
  keyframed position/style, transitions, opacity, background boxes, and clean
  selectable subtitle output.
- Raw source timestamps, edited-output timestamps, fractional/frame/SMPTE
  timecode, or configurable timestamp precision.
- Bundled/embedded font files, font downloads, arbitrary font paths, silent font
  substitution, cross-machine font portability, or a full typography editor.
- Annotation in proxy files, proxy regeneration after style changes, or using
  browser-rendered bitmaps as the native export source.
- A custom per-frame AVFoundation compositor unless the Phase 2 keyframe stress
  gate proves the selected Core Animation design impractical.
- Changes to media relinking, autosave, multiple sources/tracks, HDR guarantees,
  export presets/codecs, or non-macOS media backends.

## Completion Criteria

1. The editor can add, edit, and remove one automatic annotation with an
   installed family, size, RGB color, boldness, one of nine positions, and
   source-pixel edge margin; real changes are undoable and no-op/cancel actions
   do not affect history.
2. Preview and export show identical `speed | retained source time` semantics at
   output zero, whole retained-second changes, clip boundaries, deleted gaps,
   fractional speeds, and hour transitions.
3. The preview overlay follows the exact contained video rectangle for direct
   and proxy playback, landscape and portrait media, all nine positions, and
   resize, without intercepting editor input or overflowing its region.
4. Annotated export burns text into correctly oriented pixels while preserving
   duration, ordinary SDR appearance, audio/pitch, progress, cancellation, and
   destination safety; unannotated export remains on the prior path.
5. New saves use strict project version 2, version 1 loads as null annotation,
   settings participate in dirty/save-race/undo/redo behavior, and a missing
   saved font loads for repair but blocks annotated export without substitution.
6. Native validation rejects every malformed setting, missing font, unsupported
   bold request, invalid cue sequence, empty annotated timeline, or compositor
   failure through the existing actionable export-error flow.
7. TypeScript, Rust, browser E2E, native annotated-export, packaged macOS, and
   cue-volume stress checks pass, and README/project-format documentation matches
   the implemented behavior and limits.
