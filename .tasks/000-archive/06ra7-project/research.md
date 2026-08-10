# Research: Simple Desktop Video Editor

## Summary

Build a single-file, non-destructive desktop editor with a web frontend and a Rust backend that calls the operating system's media framework. For a macOS-first application, Tauri 2 plus AVFoundation is the leanest reliable stack: Tauri uses the operating system webview, while AVFoundation supplies the installed decoders, composition engine, time scaling, pitch-preserving audio processing, H.264/AAC encoding, progress, and cancellation. The application does not need to ship FFmpeg or another media runtime.

The recommended MVP opens one AVFoundation-readable MP4 or MOV, lets the user scrub an edited timeline, split it into ordered clips, delete clips, set each clip to 1x/2x/4x, preview those decisions, and export one H.264/AAC MP4. It should not modify the source. The edit state should be an ordered list of source ranges, while an `AVMutableComposition` and `AVAssetExportSession` perform the export.

One decision needs user input before implementation can be planned accurately: whether the first release may be macOS-only. There is no comparably complete, production-ready, pure-Rust MP4/MOV editing stack; cross-platform support without shipping a media runtime requires separate operating-system backends.

## Repository State

- The repository contains only the brief at [`task.md`](./task.md). There is no application, dependency manifest, test suite, documentation, license, or repository-level `AGENTS.md`.
- The only commit is `47da39b` (`init`), which added the brief. There is no prior architecture or behavior to preserve.
- The development machine is Apple Silicon macOS (`aarch64-apple-darwin`) with Rust 1.96.1, Node 24.13.1, npm 11.8.0, pnpm 11.1.3, and Bun 1.3.14.
- Neither `ffmpeg` nor `ffprobe` is installed on the current `PATH`, and the follow-up explicitly rules out shipping them. The revised design does not depend on either tool.

## Requirements Interpreted

### MVP behavior

1. Open one local `.mp4` or `.mov` file through a native file picker.
2. Probe it and reject invalid/unsupported media with an actionable message.
3. Display the video and allow seeking/scrubbing.
4. Start with one clip spanning the full source duration.
5. Split the selected clip at the playhead, delete a selected clip, and choose 1x, 2x, or 4x for a selected clip.
6. Play the edited sequence: skip deleted source ranges, change rate at clip boundaries, and expose an output-time playhead.
7. Export to a user-selected `.mp4` path with visible progress and cancellation.
8. Keep the original untouched and avoid leaving a partial destination on failure or cancellation.

### Deliberate MVP limits

- One source file and one video track; use the default audio track when present.
- Common, unencrypted media that AVFoundation reports as readable, playable, and exportable. MP4/MOV are containers rather than codecs, so the app still cannot claim every file with either extension is supported.
- No titles, transitions, crop, color correction, overlays, multiple tracks, arbitrary clip reordering, project files, or background render queue.
- No frame-by-frame controls or professional timecode UI. Split precision is the nearest decoded presentation timestamp selected by the preview.
- No promise to preserve HDR or specialized metadata in the first pass. Use AVFoundation's compatibility checks and reject a source/preset combination that cannot be exported as specified rather than silently producing a degraded file.

Undo/redo is small enough to include even in this narrow editor: edit state is immutable and compact, and delete/split operations are otherwise easy to perform accidentally.

## Recommended Architecture

### Desktop and frontend stack

Use Tauri 2, React, TypeScript, Vite, and pnpm.

- Tauri combines a Rust host with HTML rendered in the OS webview and does not bundle a web runtime, which directly matches the size goal ([Tauri architecture](https://v2.tauri.app/concept/architecture/)).
- Electron would make the web runtime more consistent because it bundles Chromium and Node, but that increases framework/package overhead and does not provide an editing/export API comparable to AVFoundation ([Electron overview](https://www.electronjs.org/docs/latest/), [Electron process model](https://www.electronjs.org/docs/latest/tutorial/process-model)).
- React is useful here for selection, transport, dialogs, and render state. Timeline calculations should remain framework-independent pure TypeScript rather than being embedded in components.
- Use the `objc2-av-foundation`, `objc2-core-media`, and `objc2-foundation` crates to bind the installed macOS frameworks. `objc2-av-foundation` currently exposes `AVMutableComposition`, `AVAssetExportSession`, and the relevant track APIs ([crate documentation](https://docs.rs/objc2-av-foundation/latest/objc2_av_foundation/)). This is Rust-owned application code over Apple's native media implementation, not a pure-Rust codec stack.

### Responsibility boundary

The frontend should own only interaction and serializable edit state. Rust should own filesystem paths, AVFoundation objects, compatibility validation, temporary files, export lifecycle, and cancellation.

Expose a narrow command API rather than granting the webview a general shell permission:

```text
open_media() -> MediaDescriptor | cancelled
prepare_preview(media_id) -> PreviewDescriptor
choose_export_path(suggested_name) -> path | cancelled
start_export(media_id, clips, destination) -> export_id
cancel_export(export_id)
```

Progress and completion can be Tauri events keyed by `export_id`. The Rust layer should accept validated typed clip data and build native composition objects; it should never accept executable code, shell commands, or unvalidated paths from the frontend.

Create an `AVURLAsset` for the selected file and asynchronously load duration, tracks, playability, exportability, protected-content state, dimensions, preferred transform, audio presence, and format descriptions. Reject protected, unreadable, or non-exportable assets before constructing edit state.

AVFoundation objects exposed by `objc2` are generally neither `Send` nor `Sync`. Keep them behind a dedicated macOS media service/executor and communicate with it using owned Rust request/response values. The first spike must establish the correct dispatch/threading model for Tauri commands and Objective-C completion blocks before the rest of the backend is built.

### Local media preview

First try the original file in an HTML `<video>` element. Register only the user-selected file in Tauri's runtime asset-protocol scope and pass a `convertFileSrc` URL to the frontend; do not configure a broad home-directory scope. Tauri supports serving disk files into the webview and requires asset paths to be explicitly scoped ([asset protocol scope](https://v2.tauri.app/security/asset-protocol/)); its Rust scope API can allow one selected file at runtime ([`Scopes::allow_file`](https://docs.rs/tauri/latest/src/tauri/scope/mod.rs.html)). Verify range seeking in the packaged Tauri app early, not only in a normal browser.

If the webview cannot decode an otherwise AVFoundation-readable input, generate an H.264/AAC MP4 preview proxy with `AVAssetExportSession` and use that for playback while retaining all edit points in source-time coordinates. Apple's highest-quality export preset produces H.264 video and AAC audio ([preset documentation](https://developer.apple.com/documentation/avfoundation/avassetexportpresethighestquality)). The proxy must preserve duration, orientation, and timing closely enough that source-to-preview timestamps remain valid. Cache by a fingerprint containing canonical path, file size, modification time, and proxy settings, and remove stale cache entries.

This fallback is needed because `.mp4` and `.mov` say nothing about the contained codec, while Tauri relies on the device's webview provider and version ([Tauri webview versions](https://v2.tauri.app/reference/webview-versions/)). It gives files supported by the operating system a path to the editor without making the UI implement decoding.

### Edit model

Use integer microseconds at backend/serialization boundaries to avoid accumulated floating-point drift. Convert to seconds only when interacting with browser media APIs or rendering labels.

```ts
type Clip = {
  id: string;
  sourceStartUs: number; // inclusive
  sourceEndUs: number;   // exclusive
  speed: 1 | 2 | 4;
};

type EditState = {
  sourceDurationUs: number;
  clips: Clip[]; // source order, non-overlapping
  selectedClipId: string | null;
};
```

Maintain these invariants in pure domain functions:

- `0 <= sourceStartUs < sourceEndUs <= sourceDurationUs`.
- Clips remain in source order and do not overlap.
- Split replaces one clip with two clips at a point strictly inside it; enforce a small minimum clip duration so rounding cannot create zero-length filters.
- Delete removes the clip. Export is disabled when no clips remain.
- Output duration is `sum((sourceEndUs - sourceStartUs) / speed)`.
- Output-to-source mapping walks the clips by their output duration. This single mapping drives timeline scrubbing, labels, preview seeking, and export progress.

Render clip widths by output duration, so setting 4x visibly shortens that section and the timeline matches the exported result. During playback, set `video.playbackRate` to the current clip's speed, seek over deleted gaps at clip boundaries, and advance the output playhead using `requestVideoFrameCallback` where available with media events as a fallback. Browser media elements support seeking through `currentTime` and speed through `playbackRate` ([media seeking](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Audio_and_video_delivery), [`playbackRate`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/playbackRate)).

Keep a bounded history of immutable clip arrays for undo/redo. Selection and playhead movement need not enter history.

### Export pipeline

Build one `AVMutableComposition` containing only the kept clips. For each clip:

1. Convert its integer-microsecond source bounds into `CMTime`/`CMTimeRange` with an explicit timescale.
2. Insert the source video track and optional audio track at the current output cursor using `AVMutableCompositionTrack.insertTimeRange`.
3. Copy the source video's preferred transform to the composition track so portrait media remains correctly oriented.
4. Scale the newly inserted composition range from its natural duration to `duration / speed`.
5. Advance the output cursor by the scaled duration and append the next clip.

Apple documents composition tracks specifically as a way to insert, remove, and scale media segments without changing their low-level representation, and `scaleTimeRange` presents a segment at `source.duration / target.duration` ([composition tracks](https://developer.apple.com/documentation/avfoundation/avmutablecompositiontrack), [time scaling](https://developer.apple.com/documentation/avfoundation/avmutablecomposition/scaletimerange%28_%3Atoduration%3A%29)). This directly represents split/delete/1x/2x/4x without implementing codec or container logic.

Create an `AVAssetExportSession` from the composition with `AVAssetExportPresetHighestQuality`, verify MPEG-4 output compatibility, and export to `.mp4`. Apple documents that this preset encodes H.264 video and AAC audio ([export preset](https://developer.apple.com/documentation/avfoundation/avassetexportpresethighestquality)) and that export sessions provide preset/file-type compatibility checks ([export guidance](https://developer.apple.com/documentation/avfoundation/exporting-video-to-alternative-formats)). Set the spectral audio time-pitch algorithm explicitly; Apple recommends it for scaled edits where constant pitch is desired and notes its broad rate support ([time-pitch settings](https://developer.apple.com/documentation/avfoundation/time-pitch-algorithm-settings)).

Monitor the export session's progress and terminal state, and retain it by `export_id` so cancellation can call `cancelExport`. The current `objc2-av-foundation` binding exposes progress, status, error, asynchronous completion, and cancellation, although Apple's newer async APIs may reach the bindings later ([Rust export-session API](https://docs.rs/objc2-av-foundation/latest/objc2_av_foundation/struct.AVAssetExportSession.html)). Encapsulate legacy/deprecated calls in the media adapter so they can be replaced without changing the Tauri command contract.

Write to a unique temporary file in the destination directory, then rename it to the chosen destination only after export succeeds. Cancellation and failure remove the temporary file. Always export through the quality preset in the MVP; a passthrough optimization would make cuts and speed behavior depend on codec/keyframe details.

## User Experience

Use one work-focused editor window rather than a landing page:

- Top toolbar: Open, Undo, Redo, Export.
- Main area: large video preview with play/pause, current time, total edited duration, and volume.
- Bottom timeline: one segmented video track, output-time ruler, selected clip state, and a stable playhead. Clicking or dragging scrubs.
- Contextual edit toolbar near the timeline: Split, Delete, and a 1x/2x/4x segmented speed control.
- Export dialog/state: destination picker, determinate progress when duration is known, Cancel, and a completion action to reveal the file.

Keyboard commands should cover space (play/pause), `S` (split), Delete/Backspace, and platform-standard undo/redo. Disable commands when they are invalid rather than allowing backend failures. Opening another source with unsaved edits should require confirmation.

Proxy generation and export are distinct states. A source that needs a proxy should show preparation progress and allow cancellation; the editor should not appear ready with an unseekable blank preview.

## Alternatives Considered

### Electron

Electron offers one bundled Chromium version across platforms and a familiar Node process layer. It is a reasonable fallback if Tauri's media playback or custom-protocol seeking proves unreliable on a required platform. It is not the first choice because its bundled runtime conflicts with the explicit size preference and does not solve native export by itself.

### Pure-Rust codec and container crates

The ecosystem has useful pieces, but not a cohesive replacement for this workflow:

- `mp4` reads and writes ISO-MP4 containers but does not decode, transform, or encode their media ([crate documentation](https://docs.rs/mp4/latest/mp4/)).
- Symphonia is a pure-Rust audio decoding/demuxing framework, including MP4 and AAC-LC support, but it is not an audio encoder or video editing pipeline; its video codec work is explicitly experimental and not for production ([crate documentation](https://docs.rs/symphonia/latest/symphonia/)).
- `openh264` can decode and encode H.264, but it is a Rust wrapper over more than 50,000 lines of bundled C from Cisco, not a pure-Rust codec ([crate documentation](https://docs.rs/openh264/latest/openh264/)). It also does not provide MOV/MP4 composition, AAC encoding, pitch-preserving time stretch, or export orchestration.

Combining these would require implementing timestamp normalization, keyframe-aware decoding, pixel conversion, frame-rate handling, audio resampling/time stretching, AAC encoding, interleaving, orientation/color metadata, and malformed-input hardening. That is a specialized media engine, not a smaller substitute for one. It would also support fewer real camera files than AVFoundation.

### FFmpeg or GStreamer libraries

Rust FFmpeg crates are bindings to native FFmpeg libraries, so they still require linking or shipping FFmpeg. GStreamer's Rust crate is likewise a binding and requires GStreamer plus plugins to be installed or packaged ([GStreamer Rust installation](https://docs.rs/gstreamer/latest/gstreamer/#installation)). These APIs avoid a child process but do not satisfy the no-media-runtime constraint and are at least as broad as the FFmpeg executable.

### Swift helper instead of Rust bindings

A small Swift static/dynamic helper around AVFoundation would use the same operating-system codecs and may be easier to write than unsafe Objective-C bindings. It adds a language boundary and build target, however. Start with `objc2` so the backend and Tauri host remain Rust; retain a narrow media-adapter interface so a Swift implementation can replace it if the binding/threading spike is disproportionately difficult.

### Pre-rendering every edit

Rendering a new preview after every split, delete, or speed change would make playback exact but introduces latency and cache churn for interactions that can be represented by browser seeking and playback rate. Keep preview virtual and ask AVFoundation to render only a compatibility proxy when required.

### Multiple intermediate clips plus concat demuxing

Exporting every section to a temporary file and then concatenating them is easier to inspect but adds I/O, cleanup, repeated encode setup, and more failure points. One `AVMutableComposition` is a better match for one source and a small number of clips. Revisit chunked rendering only if real inputs expose composition or cancellation problems.

## Compatibility, Packaging, and Security

- AVFoundation is available only on Apple platforms. A macOS build ships no codec binary, but a future Windows/Linux release needs distinct Media Foundation/GStreamer-style adapters or a separately installed media dependency.
- Set a minimum macOS version deliberately after the binding spike. The current host can exercise newer APIs, but the implementation should use the oldest AVFoundation surface required by the selected deployment target.
- `objc2-av-foundation` is generated FFI. Keep `unsafe` code localized in the media adapter, validate all nullable Objective-C results/errors, and do not move non-`Send` framework objects across Rust threads.
- Code signing, notarization, file-access entitlements, and hardened-runtime behavior must be exercised in a packaged build even though no external media binary is present.
- Treat paths as opaque `PathBuf` values and convert them directly to file `NSURL` values without string-built URLs. Tests must cover spaces and non-ASCII filenames even though project source remains ASCII.
- Scope frontend capabilities narrowly: dialog access, event listening, and application commands. Keep arbitrary filesystem and native framework access in Rust.
- Validate extension, AVAsset state, stream count, finite positive duration, timestamps, clip bounds, preset/file-type compatibility, output extension, and overwrite intent in Rust. Frontend validation is only ergonomic, not authoritative.
- Do not overwrite an existing destination without explicit confirmation. Never let destination equal the source path.
- Preserve/normalize rotation deliberately. Test portrait phone MOV input because rotation may be stored as metadata rather than baked into pixels.

## Testing Strategy

### TypeScript unit tests

- Split at valid and invalid positions.
- Delete first/middle/last/all clips.
- Change speed and recompute output duration.
- Map source time to output time and output time to source time at every boundary.
- Undo/redo edit commands and clear redo after a new edit.
- Serialize microsecond values without drift.

### Rust unit tests

- Convert between microseconds and `CMTime` without boundary drift.
- Validate loaded AVAsset metadata and map native errors into stable application errors.
- Reject malformed clip lists, out-of-range values, zero durations, invalid speeds, source/destination aliasing, and missing streams.
- Generate a composition instruction sequence for one/many clips, with/without audio, and 1x/2x/4x rates.
- Normalize native export progress and terminal states into stable Tauri events.
- Ensure cancellation and failure clean temporary outputs.

### Media integration tests

Use small, deterministic, project-owned fixtures created with AVFoundation/AVAssetWriter or checked in with documented provenance:

- MP4 with video and audio whose visual colors/tones change at known timestamps.
- MOV input.
- Video-only input.
- Portrait/rotation metadata input.
- A codec accepted by AVFoundation but requiring a webview preview proxy, if one is in the promised input matrix.

Export a sequence containing deletion, 2x, and 4x clips, then load the result as an AVAsset and verify duration, dimensions/orientation, stream presence, and sampled visual/audio markers. Include paths with spaces and Unicode. A packaged-app smoke test must open, seek, export, cancel, and reopen the output; browser-only tests cannot validate Tauri asset serving or AVFoundation integration.

## Implementation Shape for Planning

The planner should preserve these separations:

```text
src/
  domain/          clip invariants, commands, history, time mapping
  media/           preview controller and typed Tauri client
  components/      preview, transport, timeline, edit toolbar, export state
src-tauri/src/
  commands/        narrow Tauri command handlers
  media/asset.rs   AVURLAsset loading and typed metadata
  media/preview.rs direct/proxy preview preparation with AVFoundation
  media/export.rs  composition, export lifecycle, progress, cancellation
  media/executor.rs Objective-C object/thread ownership
  media/paths.rs   selected-path authorization and temporary destinations
```

The first implementation spike should prove three risks with a generated fixture before polishing the UI: packaged Tauri local-video seeking, safe `objc2`/Tauri threading and callbacks, and an AVFoundation split/delete/speed export whose loaded duration matches the edit model.

## Design Decisions

### Decisions made

#### Use Tauri 2 with React, TypeScript, Vite, and pnpm

Rationale: Tauri directly serves the small-bundle preference, React is sufficient for the stateful timeline UI, and Rust is an appropriate trusted boundary for files and native media APIs. Electron remains a fallback only if a required platform's system webview fails the preview spike.

Implementation consequence: scaffold a Tauri desktop SPA, keep timeline logic in pure TypeScript modules, and expose narrow Rust commands/events.

#### Do not ship or require FFmpeg

Rationale: the follow-up explicitly rejects an FFmpeg bundle, and the required edit operations are already available in macOS's installed AVFoundation framework.

Implementation consequence: there are no media sidecars or system-package prerequisites. Replace the previously proposed probe/filter/process layer with a macOS native media adapter.

#### Use AVFoundation through Rust `objc2` bindings

Rationale: `AVMutableComposition` directly represents retained ranges and rate changes, while `AVAssetExportSession` supplies hardware/system codecs, H.264/AAC output, pitch-preserving audio, progress, and cancellation. Using focused APIs is materially less work than assembling container, video, audio, resampling, and metadata crates.

Implementation consequence: add macOS-only `objc2` framework dependencies, isolate unsafe and non-`Send` objects behind a dedicated executor, and validate the binding/threading approach in the first spike.

#### Model edits as immutable source ranges

Rationale: split, delete, speed, undo, preview mapping, and export can all share one small deterministic model without altering source media.

Implementation consequence: implement and thoroughly unit-test `Clip[]` domain operations and integer-microsecond time mapping before UI integration.

#### Use direct playback with an automatic compatibility proxy

Rationale: direct playback avoids unnecessary work for common files, while a proxy prevents container extension from being mistaken for codec support.

Implementation consequence: probe every source, attempt narrowly scoped asset playback, detect media load failure, and cache a timestamp-compatible H.264/AAC proxy when needed.

#### Export one H.264/AAC MP4 from one native composition

Rationale: one documented output is easier to test and play than preserving arbitrary source formats; one composition expresses all cuts and speed changes without intermediate files.

Implementation consequence: append and scale source track ranges, export with the compatible highest-quality H.264/AAC preset, report native progress, and publish the destination atomically.

#### Preserve audio and pitch during speed changes

Rationale: the brief describes speeding video sections, not dropping their audio, and pitch-preserving tempo produces the least surprising result.

Implementation consequence: insert paired video/audio track ranges when audio exists and set the export session's spectral time-pitch algorithm.

#### Keep the first release to one source and session-only edits

Rationale: this fully covers the requested workflow without introducing project persistence, media relinking, multiple-track synchronization, or migrations.

Implementation consequence: opening a new source resets state after confirmation; project save/open and multiple source files remain future work.

### Needs input

1. **May the first usable release be macOS-only?** The alternatives are macOS using AVFoundation, separate native backends for macOS/Windows/Linux, or a deliberately restricted pure-Rust codec pipeline. **Recommendation:** make the first release macOS-only and support both Apple Silicon and Intel packaging after validating on the current Apple Silicon host. Keep the command/domain interface portable, but do not build other media backends speculatively. This determines whether the no-FFmpeg constraint remains a small implementation or becomes a multi-platform media project.

   Answer: yes
