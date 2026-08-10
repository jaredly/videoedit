# Research: Automatic Speed and Source-Time Annotation

## Summary

Add one optional, project-level annotation that is visible in edited preview and
burned into exported video. The annotation should use a compact label such as
`1.25x | 00:08`, where the multiplier is the active clip's
speed and the timestamp is elapsed retained source time. Retained source time
advances through kept source ranges before speedup and omits deleted gaps. It is
therefore distinct from both the raw media timestamp and the shorter edited
output playhead.

The existing stack can support the requested system-font chooser. A small native
command should enumerate visible font families with Core Text, which Apple
documents as returning UI-sorted installed family names. Core Text font
functions are thread-safe and can resolve a bold face for export. This avoids an
unnecessary preset-only limitation ([font family enumeration](https://developer.apple.com/documentation/coretext/ctfontmanagercopyavailablefontfamilynames%28%29),
[Core Text thread safety](https://developer.apple.com/documentation/CoreText),
[bold trait resolution](https://developer.apple.com/documentation/coretext/ctfontcreatecopywithsymbolictraits%28_%3A_%3A_%3A_%3A_%3A%29)).

Preview and export need separate render adapters over one shared data contract.
React should render a noninteractive DOM overlay sized to the actual contained
video rectangle. The native exporter should add a `CATextLayer` to an
`AVMutableVideoComposition` through `AVVideoCompositionCoreAnimationTool` and
animate its `string` property with discrete label keyframes. Apple explicitly
supports the animation tool for offline export and interprets its animations on
the media timeline ([Core Animation video tool](https://developer.apple.com/documentation/avfoundation/avvideocompositioncoreanimationtool),
[offline animation tool property](https://developer.apple.com/documentation/avfoundation/avvideocomposition/animationtool),
[`CATextLayer`](https://developer.apple.com/documentation/quartzcore/catextlayer),
[discrete keyframes](https://developer.apple.com/documentation/quartzcore/caanimationcalculationmode/discrete)).

No product decision requires user input before planning. The brief's
"excluding any deleted slices" phrase has a coherent implementation meaning:
cumulative retained source time. The remaining choices below can be made
conservatively from the current product and platform constraints.

## Repository State

- The app is a macOS 13+ Tauri 2 and React editor. It uses WebKit video for
  preview and AVFoundation for H.264/AAC MP4 export; no external media runtime
  is shipped ([`README.md`](../../README.md),
  [`tauri.conf.json`](../../src-tauri/tauri.conf.json)).
- Durable edit state currently consists of ordered source clips with one speed
  each. Output/source mapping is implemented in integer microseconds, and the
  playback hook applies the mapped clip speed to the `<video>` element
  ([`types.ts`](../../src/domain/types.ts),
  [`time.ts`](../../src/domain/time.ts),
  [`useEditedPlayback.ts`](../../src/hooks/useEditedPlayback.ts)).
- `VideoPreview` already computes the exact contained video dimensions inside
  the preview stage. That result is the correct geometry anchor for an overlay;
  positioning against the black preview stage would be wrong for letterboxed or
  pillarboxed media ([`VideoPreview.tsx`](../../src/components/VideoPreview.tsx)).
- Export builds one `AVMutableComposition`, inserts only retained source ranges,
  scales each inserted video/audio range, copies the source preferred transform,
  and passes the composition to `AVAssetExportSession`. There is currently no
  video composition or graphics overlay ([`export.rs`](../../src-tauri/src/media/export.rs)).
- The existing custom-speed modal provides local form draft state, validation,
  Escape behavior, focus trapping, and trigger-focus restoration that the new
  modal can follow without introducing a generalized modal framework
  ([`ClipSpeedDialog.tsx`](../../src/components/ClipSpeedDialog.tsx),
  [`App.tsx`](../../src/App.tsx)).
- The worktree contains overlapping, uncommitted timeline zoom and save/load
  work. The save/load work is actively migrating editor initialization and media
  session APIs, and it has introduced a strict version 1 `.videoedit` schema
  containing source identity and clips
  ([save/load plan](../06sal-save-and-load/plan.md),
  [`project.rs`](../../src-tauri/src/media/project.rs)). Annotation planning
  must start from the completed form of that work rather than restoring the old
  hook contracts.
- At this research snapshot, all 11 Rust tests pass. `pnpm test` has 40 passing
  and 6 failing tests, and `pnpm build` fails with three TypeScript errors,
  because the in-progress save/load hooks and `MediaClient` have changed before
  `App.tsx` and its mocks were migrated. These are existing integration failures,
  not failures caused by annotation work.
- The repository history has only two commits (`47da39b`, `f1de8b5`), so recent
  architectural intent is documented more accurately by adjacent task research,
  plans, and current worktree changes than by commit history.

## Requirement Interpretation

### User-visible behavior

1. An Annotation command is available for an open video and opens a modal.
2. Applying the modal adds one overlay across the edited sequence. Reopening it
   edits that overlay, and an explicit Remove action turns it off.
3. The modal chooses installed font family, source-pixel font size, RGB color,
   bold on/off, one of nine positions, and an edge margin.
4. The preview displays the annotation at the same semantic position, style,
   and text as export.
5. The label changes at active-clip boundaries and whole retained-source-second
   boundaries. It remains stable between those events.
6. Adding, editing, and removing the annotation are undoable editing operations
   and durable project changes. Merely opening or cancelling the modal is not.
7. Export without an annotation uses the current native path unchanged. Export
   with an annotation burns the text into the video pixels.

### Meaning of source-time

Use cumulative retained source time:

```text
retainedTimeUs =
  sum(sourceEndUs - sourceStartUs for clips before the active clip)
  + (currentSourceTimeUs - activeClip.sourceStartUs)
```

For example, suppose the kept ranges are source `00:00-00:05` at 1x and
`00:10-00:20` at 2x. At the start of the second clip:

- raw source time is `00:10`;
- edited output time is `00:05`;
- retained source time is `00:05`.

The annotation should show `2x | 00:05`. It then advances through the next
ten retained source seconds twice as fast as wall-clock playback. This is the
only interpretation that simultaneously communicates pre-speedup time and
excludes deleted slices.

Format the timestamp as whole seconds using `MM:SS` while the retained time is
less than one hour, then `H:MM:SS` once it reaches one hour. Let the hour field
expand naturally for long recordings. Whole-second precision is appropriate for
viewer comprehension, keeps cue count bounded, and avoids claiming professional
frame timecode that the app does not provide. Use the existing speed formatter
so `1`, `1.25`, and `15` remain consistent with clip labels.

### Scope boundaries

- One automatic annotation, not an arbitrary text/title track.
- One style and position for the complete edited sequence; only its generated
  speed and timestamp text change over time.
- No per-clip annotation overrides, keyframed styling, animation transitions,
  background box controls, opacity control, arbitrary text, or multiple overlays.
- No clean subtitle track. The export is a burned-in visual annotation, because
  otherwise visibility would depend on player subtitle support and user settings.
- Preview proxy generation remains source-only. React overlays the proxy just as
  it overlays a directly playable source; annotation changes must not regenerate
  the proxy.

## Recommended Data Model

Keep the durable settings independent of rendering technology:

```ts
type AnnotationPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "left-center"
  | "center"
  | "right-center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

type AnnotationSettings = {
  fontFamily: string;
  fontSizePx: number;
  color: string; // canonical #rrggbb
  bold: boolean;
  position: AnnotationPosition;
  marginPx: number;
};

type EditState = {
  sourceDurationUs: number;
  clips: Clip[];
  annotation: AnnotationSettings | null;
  selectedClipId: string | null;
};
```

`null` means no annotation. This is simpler than an `enabled` field with hidden
disabled settings, makes `hasEdits` unambiguous, and gives the modal a clear
Add/Edit/Remove lifecycle. The modal can seed defaults when the value is null.

Font size and margin should be integer pixels in the oriented output render
space. This gives preview/export an exact shared unit. The preview multiplies
both by the contained-video scale; export uses them directly in the video
composition render coordinates. Seed resolution-relative defaults, but persist
the resulting explicit pixel values after Apply.

Recommended validation contract:

- `fontFamily`: trimmed, nonempty, reasonably length-bounded, and present in the
  current native font list at export time.
- `fontSizePx`: safe integer from 8 through 512.
- `color`: exactly `#[0-9a-f]{6}` after lowercase canonicalization.
- `bold`: Boolean; if enabled, the chosen family must resolve a bold trait.
- `position`: exactly one of the nine enum values.
- `marginPx`: nonnegative safe integer no larger than half the smaller oriented
  video dimension. It affects both axes for corners, only the vertical axis for
  top/bottom center, only the horizontal axis for left/right center, and neither
  axis for center.

Clamp the text layout region within render bounds even after validation. A very
large font or long hour value must truncate or reduce within its region rather
than render outside the frame. Because the label is short and fixed in structure,
a full-width one-line text layer with left/center/right alignment is sufficient.

## Shared Time and Label Logic

Extend the pure time-mapping layer rather than deriving annotation time in a
component. `outputToSource` already walks clips in output order. Track a second
cursor containing cumulative retained source duration and return
`retainedTimeUs` with the active clip/source/output values. Exact output
boundaries should continue to belong to the following clip, so the speed label
changes at the same instant as playback rate.

Add pure functions for:

- retained source duration of all clips;
- output-to-source mapping with retained time;
- duration-aware source timestamp formatting;
- the full annotation label;
- native-style cue generation from clips.

The frontend and Rust must share the same integer rules even though they cannot
share code. For an output position within a clip, use the existing rounded
microsecond mapping. Native cue times should be generated at:

- output time zero;
- every clip output start, to change the speed immediately;
- every whole retained-source-second boundary strictly inside a clip.

Given the example above, cues include `1x | 00:00` at output zero and
`2x | 00:05` at the second clip's output start. Unit-test identical golden
cases in TypeScript and Rust, including deleted gaps, fractional speed, exact
boundaries, an empty timeline, and a final partial second.

Cue storage is `O(number of retained source seconds + number of clips)`. That is
substantially smaller than per-frame data and reasonable for normal recordings,
but it should receive a stress test with multi-hour synthetic timelines before
the native adapter is finalized. Do not silently lower timestamp precision to
work around a native performance problem; fail the implementation gate and
reconsider the compositor if practical recordings cannot be exported.

## Font Discovery and Resolution

Add a narrow `list_annotation_fonts` Tauri command and a corresponding cached
`MediaClient` method. On macOS it should use
`CTFontManagerCopyAvailableFontFamilyNames`, which returns visible installed
families already sorted for UI display. Core Text is preferable to
`NSFontManager` here because its individual functions and font objects are
documented as thread-safe, while the Rust AppKit binding marks `NSFontManager`
as main-thread-only.

Return structured options such as `{ family, supportsBold }`. Resolve each
family with `CTFontCreateWithName`; probe bold support with
`CTFontCreateCopyWithSymbolicTraits`. The demo client can return a deterministic
small list. If native enumeration unexpectedly fails, the modal may fall back
to a short known-macOS list such as Helvetica, Menlo, and Georgia, but the native
export boundary must still validate the selected family.

Store the family name plus the separate bold flag, not a CSS stack or arbitrary
font file path. The browser can use the installed family through the `fontFamily`
style property, while native export resolves a `CTFont` from the same family.
Do not silently substitute another family when a saved project's font is no
longer installed. Load the project so the user can repair it, mark the missing
choice in the modal, and reject export with an actionable error until a valid
font is selected.

System-font projects are inherently machine-dependent. That limitation is
preferable to embedding licensed font files or pretending a fallback is the
chosen typeface, and it directly matches the brief's preference for system fonts.

## Preview Rendering

Add a small annotation overlay component inside `VideoPreview`:

- Reuse `videoSize` so the overlay has exactly the rendered video's width and
  height and stays centered with it.
- Convert `fontSizePx` and `marginPx` using the uniform ratio between media width
  and contained preview width.
- Use a nine-position grid mapping, text alignment matching the horizontal
  position, `white-space: nowrap`, and `pointer-events: none`.
- Apply the configured family, boldness, and color through React style values.
- Add a fixed dark text shadow for legibility. Mirror the same shadow in the
  native layer; it is a rendering invariant, not another user setting.
- Mark the rapidly changing overlay as presentation-only for assistive
  technology. The modal and toolbar state provide the accessible controls.

Pass the current mapped label from `App`, derived from `playback.playheadUs` and
the current clips. The playback hook already publishes at about 30 Hz during
playback and forces state publication after seeks, which is sufficient for a
whole-second label. Do not add an independent timer; it would drift from media
time, behave incorrectly while paused/seeking, and duplicate clip-boundary logic.

Preview parity must cover direct media and a proxy, landscape and portrait
dimensions, resize at 900x620 and 1180x760, and all nine positions. Overlay
layout must follow the video rectangle, not the stage border.

## Native Export Rendering

Keep annotation construction in a focused native module adjacent to export.
The recommended sequence is:

1. Validate clips and optional annotation settings before starting the worker.
2. Build and time-scale the `AVMutableComposition` exactly as today.
3. When annotation is present, create an `AVMutableVideoComposition` configured
   from the completed composition so its instructions, frame duration, render
   size, and source spatial transforms are retained. Apple documents that the
   properties-of-asset constructor configures presentation instructions and
   spatial properties ([video composition from asset properties](https://developer.apple.com/documentation/avfoundation/avmutablevideocomposition/videocomposition%28withpropertiesof%3Acompletionhandler%3A%29)).
4. Create an oriented render-size parent `CALayer`, add the video layer, and add
   one `CATextLayer` above it. Configure font, size, color, horizontal alignment,
   position, margin, one-line bounds, content scale, geometry direction, and the
   fixed shadow. `CATextLayer` accepts `CTFont`, `CGFont`, `NSFont`, or a font name
   ([text-layer font](https://developer.apple.com/documentation/quartzcore/catextlayer/font));
   use the resolved `CTFont` to avoid ambiguous fallback.
5. Put the generated labels into a `CAKeyframeAnimation` for key path `string`,
   use discrete calculation mode, normalized key times plus the final `1.0`
   endpoint, begin at `AVCoreAnimationBeginTimeAtZero`, and keep the animation
   after completion. These timing requirements come directly from Apple's
   animation-tool contract.
6. Attach an `AVVideoCompositionCoreAnimationTool` using the video-layer and
   parent-layer form, assign the resulting video composition to the export
   session, and retain all layers/animations until export completes.
7. Preserve current audio time pitch, cancellation, progress, temporary output,
   and atomic destination installation behavior.

When annotation is null, do not create or attach a video composition. That keeps
existing unannotated export behavior and performance isolated from the new
graphics path.

The Rust dependency surface will need the `AVVideoComposition` feature in
`objc2-av-foundation` plus matching 0.3.x Core Animation/Core Text bindings and
the Core Graphics APIs needed for layer geometry and RGB colors. Keep all
Objective-C/Core Foundation ownership and `unsafe` calls inside the native
adapter.

Adding a video composition forces frame compositing and can affect throughput,
HDR/color handling, and transform behavior. The app already declines to
guarantee HDR metadata, but annotation export must still preserve oriented
dimensions, audio, duration, and ordinary SDR color. A portrait fixture and a
pixel-inspection integration test are required before treating this path as
complete.

## Modal and Editor Integration

Put a Lucide annotation/captions icon in the project-level editor toolbar, not
inside the selected-clip speed controls. It should be disabled without media and
expose Add annotation or Edit annotation through its accessible name/title. An
active/pressed visual state indicates that an annotation exists.

The modal should follow existing focus/dismissal behavior and contain:

- an installed-font family select;
- numeric font size with a `px` unit;
- native color input plus visible swatch/value;
- a Bold checkbox;
- a stable 3x3 position picker with accessible names for all nine positions;
- numeric edge margin with a `px` unit, disabled for center;
- Cancel and Apply actions;
- Remove annotation when editing an existing annotation.

Use local draft state and validate on submit. Apply or Remove should call one
domain operation and create one history entry. Cancel, Escape, font-list loading,
and no-op Apply should not alter history. Restore focus to the toolbar trigger.
Extend the global keyboard guard so split/delete/space/undo shortcuts do not run
through either configuration modal, and prevent annotation/export dialogs from
stacking.

The dialog is larger than the speed modal but still must fit the existing
900x620 minimum window. Use compact two-column rows where labels remain clear,
not nested cards. Font loading and missing-font errors should not resize the
dialog unpredictably.

## Export, Project, and Dirty-State Contracts

Extend `startExport` and the native `start_export` command with
`annotation: AnnotationSettings | null`. Rust must validate every field even
though the modal validates first. Build cues natively from the validated clips;
do not accept frontend-generated label strings or timing arrays as authoritative.

The in-progress project version 1 is deliberately strict, requires all fields,
rejects unknown fields, and was designed so later semantic additions use a new
version. Annotation settings are durable output decisions, so they belong in the
project document and saved checkpoint. The clean approach is:

- add project version 2 with nullable `timeline.annotation`;
- parse version 1 into the current model with `annotation: null`;
- serialize all new saves as version 2;
- return annotation settings in `LoadedProject` and accept them in
  `save_project`;
- replace the clip-only persistence signature with a persistent edit signature
  containing clips and annotation, while still excluding selection, playhead,
  history, proxy state, and export jobs.

Although version 1 is still uncommitted at this snapshot, silently widening it
would contradict the neighboring task's explicit strict-schema contract and its
tests. An explicit v1-to-v2 migration is small and establishes the intended
version dispatch before the first post-clip feature.

Opening a v1 project should yield a clean project with no annotation. Opening a
v2 project with a now-missing font should succeed but block annotated export
until repaired. Adding/removing/editing annotation must participate in dirty
state, unsaved replacement confirmation, save races, undo, and redo exactly like
clip edits.

## Validation and Failure Behavior

Frontend validation provides immediate modal feedback. Rust remains the trusted
boundary and must reject:

- malformed/missing annotation fields or unknown enum values;
- unsafe, fractional, negative, oversized, or dimension-incompatible sizes and
  margins;
- malformed RGB strings;
- missing font family, failed regular resolution, or requested bold without a
  matching bold font;
- cue time overflow, non-monotonic cues, empty annotated export, or invalid clip
  state;
- video-composition creation failure, invalid render size/frame duration,
  unsupported export session composition, or Core Animation setup failure.

An annotation failure must surface through the existing export failure state,
remove the temporary file, and preserve any previous destination. Project load
errors must preserve the current editor. Modal font-list failure should retain a
small fallback list and a visible error rather than closing the dialog.

## Alternatives Considered

### Small preset font list only

This is easy, but macOS already provides a native visible-family enumeration API
and the app has a Rust bridge. Presets should be a failure fallback, not the
primary design.

### Browser font probing or Local Font Access

CSS can request a family but cannot reliably enumerate all installed fonts, and
browser-specific local-font APIs would not solve native export resolution. Core
Text supplies one authoritative platform list for both renderers.

### DOM preview only

This would satisfy the editor screenshot but not the exported video. The feature
must be represented in native export data, not treated as cosmetic UI.

### Raw source timestamp

Showing the original asset timestamp is simpler because the media element
already exposes it, but it visibly jumps across deleted gaps and directly
contradicts the brief.

### Edited output timestamp

The transport already exposes this value, but it measures sped-up wall-clock
duration. It would not tell a viewer how much original retained time has passed.

### One text layer per timestamp

Creating thousands of overlapping layers and animating their opacity is possible
but heavier and harder to validate. One `CATextLayer` with discrete string
keyframes expresses the same timeline with much less layer state.

### Custom per-frame video compositor

A custom compositor can compute text from each render request and avoids the
keyframe array, but it requires implementing AVFoundation compositor protocols,
pixel-buffer drawing, cancellation, color-space behavior, and thread safety
through generated Rust bindings. That is disproportionate unless stress testing
shows Core Animation keyframes cannot handle practical recordings.

### Render annotation bitmaps in the webview

Sending canvas frames or text images to Rust creates preview/export font
differences, large IPC/file payloads, scaling artifacts, and cleanup work. Native
Core Text and `CATextLayer` are the appropriate export renderer.

## Testing and Verification

### TypeScript domain and hook tests

- Map output time to retained time across deleted gaps, fractional speeds, exact
  boundaries, final time, and empty clips.
- Format `MM:SS` below one hour and `H:MM:SS` at and above one hour, including
  labels beyond 100 hours.
- Validate/canonicalize every annotation field and preserve object identity for
  invalid or no-op edits.
- Add/edit/remove annotation through history; cover undo, redo, and redo
  invalidation.
- Restore v2 state and ensure v1 migration supplies null annotation.
- Include annotation in persistent edit snapshots while excluding selection.
- Verify source-pixel scaling and nine-position geometry independently of React.

### Component and application tests

- Open the modal, load fonts, apply defaults, edit every field, cancel, Escape,
  remove, and restore focus.
- Cover invalid size/color/margin, missing font, unsupported bold, async font-list
  failure, and modal shortcut suppression.
- Seek/play through a deletion and speed boundary and assert exact label changes.
- Assert the overlay matches the contained video bounds after resize and never
  intercepts pointer/scrub actions.
- Verify export and save payloads contain the current annotation and that v1/v2
  project loads reset history/playback correctly.

### Rust unit and integration tests

- Mirror all annotation validation cases.
- Generate exact cue strings/times for mixed retained ranges and speeds, including
  a whole-second boundary coincident with a clip boundary.
- Enumerate at least one visible system family and resolve regular/bold variants
  without using AppKit main-thread state.
- Export the deterministic solid-color fixture with a known font/color/position,
  sample frames before and after a timestamp/speed change, and verify overlay
  pixels appear only in the expected region while duration and dimensions remain
  correct.
- Repeat native export with audio and verify audio remains present.
- Add a portrait/preferred-transform fixture and verify all edge positions use
  oriented output coordinates.
- Preserve cancellation, failure cleanup, and unannotated export coverage.
- Stress cue construction and a native annotated export with a synthetic
  multi-hour timeline before accepting the keyframe approach.

### End-to-end and packaged checks

- Extend browser E2E at 900x620 and 1180x760 for modal layout, a corner and center
  position, video-bound scaling, live label changes, and project save/reload.
- Inspect screenshots rather than accepting baselines mechanically.
- Exercise direct preview and proxy preview in the packaged WKWebView.
- Perform a packaged native export, inspect representative frames, and confirm
  preview/export text, style, position, duration, transform, and audio agree.

The later implementation stage should restore the frontend baseline from the
save/load task before attributing new failures to annotation code. Final
verification remains the repository's full `pnpm test`, `pnpm build`,
`pnpm test:e2e`, Rust format/clippy/test suite, plus the packaged macOS smoke
checks above.

## Design Decisions

### Decisions made

#### Define timestamp as cumulative retained source time

Rationale: it excludes deleted slices while still measuring source time before
speedup. Raw source time jumps across deletions, and output time measures the
already sped-up result.

Implementation consequence: extend the time mapper with a retained-source
cursor and use it for both preview labels and native export cues.

#### Use one compact label updated at whole source seconds

Rationale: `speed | MM:SS` below one hour and `speed | H:MM:SS` afterward avoid
an unnecessary zero-valued hour field while remaining useful to viewers without
implying frame-accurate timecode.

Implementation consequence: generate label changes at clip starts and whole
retained-second boundaries; keep formatting identical in TypeScript and Rust.

#### Model annotation as nullable durable edit settings

Rationale: null cleanly represents no overlay and supports explicit Add, Edit,
and Remove operations without retaining hidden disabled preferences.

Implementation consequence: add `AnnotationSettings | null` to editor history,
export payloads, project persistence, dirty signatures, undo, and redo.

#### Enumerate system font families with Core Text

Rationale: the macOS API returns visible UI-sorted installed families and is
thread-safe, so the brief's preferred system-font experience is feasible.

Implementation consequence: add a cached native font-list command, resolve bold
traits natively, use only a small preset list as an enumeration-failure fallback,
and reject missing saved fonts instead of silently substituting.

#### Express size and margin in oriented source pixels

Rationale: source pixels provide an exact shared unit between the downscaled DOM
preview and native output coordinates.

Implementation consequence: scale values for preview, use them directly for
export, validate against oriented dimensions, and persist explicit integers.

#### Render preview in React and export with Core Animation

Rationale: the existing WebKit preview is virtual while export is AVFoundation;
each needs a native renderer over shared settings and time semantics.

Implementation consequence: add a DOM overlay locked to `videoSize` and a
`CATextLayer` driven by discrete string keyframes through
`AVVideoCompositionCoreAnimationTool`.

#### Leave unannotated export on the current path

Rationale: video composition adds processing and compatibility risk that should
not affect projects that do not use the feature.

Implementation consequence: construct and attach `AVMutableVideoComposition`
only when annotation settings are present.

#### Add project v2 and migrate v1 to no annotation

Rationale: the in-progress v1 contract intentionally rejects unknown fields and
reserves semantic additions for a later version.

Implementation consequence: dispatch both versions explicitly, map v1 to null
annotation, write v2, and replace clip-only save checkpoints with full persistent
edit checkpoints.
