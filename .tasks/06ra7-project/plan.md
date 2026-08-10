# Plan: Simple macOS Video Editor

## Objective

Build a macOS-only Tauri 2 desktop application that opens one AVFoundation-readable MP4 or MOV, provides non-destructive split/delete/1x/2x/4x editing with an edited preview, and exports a new H.264/AAC MP4 through AVFoundation. The application must not ship or require FFmpeg or another media runtime.

The frontend will use React, TypeScript, Vite, and pnpm. Pure TypeScript will own edit-state calculations; a narrow Rust adapter using `objc2` AVFoundation bindings will own media inspection, compatibility proxies, native composition/export, paths, progress, and cancellation.

## Planning Inputs

- The repository currently contains only `task.md` and `research.md`; all application and test infrastructure must be created.
- The answered design decision permits a macOS-only first release.
- The first release handles one source, one video track, the default audio track when present, session-only edits, and H.264/AAC MP4 output.
- The implementation should support both Apple Silicon and Intel packaging, but initial runtime verification will occur on the available Apple Silicon host.
- Start with a macOS 13 deployment target if all required APIs are available there. Raise it only when the native binding spike demonstrates a concrete requirement, and document the result.

## Phase 1: Scaffold and Prove the Native Media Path

### Files and modules

- Create root frontend/tooling files: `package.json`, `pnpm-lock.yaml`, `index.html`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `tsconfig.node.json`, and `.gitignore`.
- Create the minimal React shell in `src/main.tsx`, `src/App.tsx`, `src/styles.css`, and `src/vite-env.d.ts`.
- Create the Tauri application in `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src-tauri/src/main.rs`, and `src-tauri/src/lib.rs`.
- Add the native media boundary in `src-tauri/src/media/mod.rs`, `src-tauri/src/media/executor.rs`, `src-tauri/src/media/asset.rs`, and `src-tauri/src/media/error.rs`.
- Add small project-owned media fixtures under `src-tauri/tests/fixtures/`, with a short provenance note beside them.

### Work

1. Pin compatible Tauri 2, React, TypeScript, Vitest, Testing Library, and `objc2` framework-crate versions. Enable only the AVFoundation/CoreMedia/Foundation features actually used.
2. Configure a single editor window with a practical minimum size and a restrictive default Tauri capability set. Do not grant shell execution or broad filesystem access.
3. Establish a dedicated macOS media executor/service so non-`Send` and non-`Sync` Objective-C objects never cross arbitrary Tauri worker threads. Keep `unsafe` calls inside the media module and exchange owned Rust data with command handlers.
4. Prove that Rust can create an `AVURLAsset`, load duration/tracks/playability/exportability asynchronously, and convert native failures into owned Rust errors without leaking callback blocks or AVFoundation objects.
5. Prove that Rust can build a two-range `AVMutableComposition`, scale one range, export it through `AVAssetExportSession`, observe progress/completion, and cancel a second export.
6. Prove that a fixture served through a narrowly allowed Tauri asset URL loads and seeks in the packaged webview, including a seek away from time zero.
7. Record the lowest verified macOS deployment target in the Tauri/Cargo configuration.

### Error cases

- Missing or unreadable file, no video track, protected media, indefinite/invalid duration, incompatible export preset/file type, Objective-C nullable result, native callback error, cancelled export, and temporary-file cleanup.
- Executor shutdown while a callback is pending and duplicate completion/cancellation signals.

### Tests and validation

- Add macOS-gated Rust integration tests for asset inspection, scaled composition duration, progress terminal state, cancellation, and temporary-file cleanup.
- Run `pnpm test`, `pnpm build`, `cargo test --manifest-path src-tauri/Cargo.toml`, and `cargo check --manifest-path src-tauri/Cargo.toml`.
- Run the minimal Tauri app and manually verify local video load and seeking in the actual webview.

### Exit gate

Do not build the full editor until local webview seeking and AVFoundation composition/export work through `objc2`. If the only blocker is unsafe binding/callback complexity, preserve the Rust media interface but replace its implementation with a small Swift AVFoundation helper; do not fall back to FFmpeg silently.

## Phase 2: Define the Edit Domain and Typed Contracts

### Files and modules

- Add `src/domain/types.ts`, `src/domain/clips.ts`, `src/domain/time.ts`, and `src/domain/history.ts`.
- Add `src/domain/*.test.ts` for pure domain coverage.
- Add matching serializable native types and validation in `src-tauri/src/media/model.rs` and `src-tauri/src/media/validate.rs`.
- Add typed frontend/native transport wrappers in `src/media/client.ts` and `src/media/events.ts`.

### Work

1. Define clips using stable IDs, inclusive source start/exclusive source end in integer microseconds, and speed restricted to `1 | 2 | 4`.
2. Implement initialization, split, delete, speed change, selection repair, output-duration calculation, source-to-output mapping, and output-to-source mapping as pure functions.
3. Enforce ordered, non-overlapping, positive-duration clips within the source duration. Use a documented minimum clip duration to prevent rounding into invalid `CMTimeRange` values.
4. Add bounded immutable undo/redo history for edit operations. Exclude playhead movement and selection-only changes from history.
5. Define stable command/event payloads for media descriptors, preview jobs, export jobs, progress, cancellation, completion, and application error codes.
6. Revalidate every clip list in Rust; never trust TypeScript validation or accept native composition instructions from the webview.

### Error cases

- Split at/outside a boundary, zero-length results, missing selection, deletion of the final clip, invalid speed, overflow/non-finite transport values, overlapping/reordered clips, stale media ID, and playhead mapping exactly at clip/output boundaries.

### Tests and validation

- Unit-test every operation at first/middle/last clip positions and at microsecond boundaries.
- Add round-trip mapping tests and property-style cases asserting that valid edits preserve all domain invariants.
- Test undo/redo branching, history bounds, output duration after mixed rates, and Rust rejection of malformed serialized edits.
- Run TypeScript tests and Rust unit tests before adding UI state.

## Phase 3: Implement Media Import and Preview Preparation

### Files and modules

- Add `src-tauri/src/commands/mod.rs` and `src-tauri/src/commands/media.rs`.
- Complete `src-tauri/src/media/asset.rs`; add `src-tauri/src/media/paths.rs`, `src-tauri/src/media/preview.rs`, and `src-tauri/src/media/registry.rs`.
- Add frontend orchestration in `src/media/previewController.ts` and `src/hooks/useMediaSession.ts`.
- Add initial UI pieces in `src/components/EditorToolbar.tsx`, `src/components/VideoPreview.tsx`, and their tests.

### Work

1. Implement `open_media` using a native single-file picker filtered to MP4/MOV. Canonicalize the selected path, inspect it with AVFoundation, register an opaque media ID, and return only the typed metadata and narrowly scoped preview URL needed by the frontend.
2. Authorize the selected file in Tauri's runtime asset-protocol scope rather than granting a home-directory or wildcard scope.
3. Load the original URL in `<video>`. On a genuine media decode/load failure, call `prepare_preview` rather than treating an ordinary network/permission error as codec incompatibility.
4. Implement proxy creation with `AVAssetExportSession` and the compatible highest-quality H.264/AAC MP4 preset. Preserve duration and preferred transform, emit preparation progress, and support cancellation.
5. Store proxies only in the application cache. Key them by canonical path, file size, modification timestamp, and proxy settings; authorize only the resulting cache file for preview.
6. Remove incomplete proxies immediately and prune stale cache records on startup/open. Reuse a completed valid proxy without re-exporting.
7. Confirm before replacing a source when the current session contains edits; a confirmed replacement clears edit/history/playback/export state.

### Error cases

- Picker cancellation, extension mismatch, source removed or changed after selection, inaccessible sandbox path, AVFoundation-unreadable media, asset URL scope failure, webview decode failure, proxy preset incompatibility, disk-full/write failure, proxy cancellation, and stale cache entries.

### Tests and validation

- Rust tests for canonical paths, exact asset scoping, metadata mapping, cache fingerprints, stale/incomplete proxy cleanup, proxy progress, and cancellation.
- Component tests for empty/loading/ready/error/proxying states and retry/cancel actions.
- Integration-test original preview and forced proxy preview using deterministic fixtures.
- Verify no command exposes arbitrary filesystem or shell capabilities.

## Phase 4: Build the Editing and Preview Workflow

### Files and modules

- Add `src/hooks/useEditorState.ts` and `src/hooks/useEditedPlayback.ts`.
- Add `src/components/TransportControls.tsx`, `src/components/Timeline.tsx`, `src/components/TimelineClip.tsx`, `src/components/EditToolbar.tsx`, `src/components/TimeDisplay.tsx`, and focused styles/tests.
- Complete `src/App.tsx` and the editor layout in `src/styles.css`.

### Work

1. Build a single work-focused window: compact top toolbar, large video preview, transport row, segmented single-track timeline, and contextual split/delete/speed controls.
2. Render clip widths by output duration so changing a clip to 2x/4x visibly shortens it. Keep fixed timeline/control dimensions so selection, labels, and hover states do not shift layout.
3. Implement click and drag scrubbing in output time, map it to source time, pause safely during drag, and resume only when appropriate.
4. During playback, set the source video's `playbackRate` for the active clip, jump deleted gaps at clip ends, and keep an output-time playhead synchronized with `requestVideoFrameCallback` plus a media-event fallback.
5. Handle exact boundaries deterministically so playback neither repeats the previous frame range nor skips the first frame range of the next clip due to floating-point comparisons.
6. Wire Split, Delete, 1x/2x/4x, Undo, Redo, and source replacement to the domain operations. Disable invalid commands and disable export when no clips remain.
7. Add platform-standard keyboard behavior: Space play/pause, `S` split, Delete/Backspace delete, and Command-Z/Command-Shift-Z undo/redo. Ignore edit shortcuts while text/dialog controls own focus.
8. Use Lucide icons for familiar toolbar commands with tooltips and accessible names. Keep visible text focused on media state and commands rather than feature explanations.

### Error cases

- Play promise rejection, seek interrupted by a second seek, playback crossing several very short clips, deleting the active clip, rate change at the playhead, end-of-timeline behavior, no audio, proxy/source duration mismatch, window resize, and keyboard shortcuts during dialogs.

### Tests and validation

- Component/integration tests for selection, split/delete/rate changes, command enablement, shortcuts, undo/redo, and output-time labels.
- Fake-media-controller tests for edited playback transitions and boundary races without relying on browser codec timing.
- Browser UI tests with a mocked Tauri client for open, proxy, edit, error, and empty-timeline states.
- Use Playwright screenshots at the minimum window size and a large desktop size to check layout, text fitting, control stability, and absence of overlap.

## Phase 5: Implement Production Export

### Files and modules

- Complete `src-tauri/src/media/export.rs` and the export-job portion of `src-tauri/src/media/registry.rs`.
- Add export commands/events to `src-tauri/src/commands/media.rs`.
- Add `src/hooks/useExport.ts`, `src/components/ExportDialog.tsx`, `src/components/ExportProgress.tsx`, and their tests.

### Work

1. Implement `choose_export_path` with an `.mp4` save picker and a source-derived default filename. Reject the source path and require explicit confirmation before replacing an existing destination.
2. Re-inspect the registered source immediately before export, then validate all clips against its current duration.
3. Create video and optional audio composition tracks. For every kept clip, insert its source ranges at the output cursor, preserve the source preferred transform, scale the inserted range to `duration / speed`, and advance the cursor using `CMTime` arithmetic.
4. Create an `AVAssetExportSession` with the highest-quality preset, verify MPEG-4 compatibility, select the spectral audio time-pitch algorithm, and export to a unique temporary file in the destination directory.
5. Retain each export session by opaque `export_id`, normalize native progress/status/error into typed events, prevent conflicting concurrent exports for the same media session, and implement idempotent cancellation.
6. Rename the temporary file to the destination only after success. Remove it after cancellation/failure and leave an existing destination untouched until replacement is ready.
7. Present progress, Cancel, native error details mapped to actionable UI messages, success state, and Reveal in Finder. Keep editing disabled only where necessary; never imply an incomplete file is usable.

### Error cases

- Empty/malformed clips, source changed or disappeared, no compatible tracks/preset/file type, transform/orientation failure, export session creation failure, output exists, destination equals source, permission/disk-full error, native cancellation race, duplicate completion event, application close during export, and atomic rename failure.

### Tests and validation

- Rust composition tests for one clip, multiple kept ranges, deleted gaps, mixed 1x/2x/4x speeds, video-only input, and portrait transform.
- AVFoundation integration tests that reload exported results and assert expected duration tolerance, H.264 video, AAC audio when present, dimensions/orientation, and known visual/audio markers.
- Test progress monotonicity, terminal-event uniqueness, cancellation cleanup, destination preservation, and paths containing spaces/Unicode.
- Frontend tests for save cancellation, progress, cancellation, retryable failure, success, and reveal behavior.

## Phase 6: Harden, Document, and Package

### Files and modules

- Add `README.md` and any small fixture/license notices required by the final dependencies/assets.
- Finalize Tauri icons, bundle metadata, deployment target, and release configuration under `src-tauri/`.
- Add CI scripts/configuration only if they can run the actual frontend and macOS Rust test commands used locally.

### Work

1. Exercise the promised media matrix: MP4, MOV, audio/no-audio, portrait rotation, direct preview, proxy preview, and unsupported/protected media.
2. Review all Tauri capabilities and Objective-C `unsafe` blocks. Confirm there is no FFmpeg binary, crate binding, download step, shell permission, or broad filesystem scope.
3. Add startup/application-close cleanup for abandoned proxy/export temporaries and graceful cancellation of active native jobs.
4. Document prerequisites, supported inputs/output, macOS minimum version, development/test/build commands, native architecture, current limitations, and the fact that media support follows AVFoundation.
5. Build and smoke-test the Apple Silicon app. Build the `universal-apple-darwin` artifact and inspect both slices; record that Intel runtime validation requires Intel hardware if none is available.
6. Run a packaged-app end-to-end smoke test: open, seek, split twice, delete a middle clip, set another clip to 4x, preview transitions, undo/redo, export, cancel a second export, and reopen the successful result.
7. Capture final desktop screenshots and verify the editor at its minimum and normal window sizes.

### Final validation

- `pnpm test`
- `pnpm build`
- Browser UI/Playwright test command established by the scaffold
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Tauri development smoke test on Apple Silicon macOS
- Tauri production and universal macOS builds

## Out of Scope

- Windows, Linux, iOS, or Android media backends.
- FFmpeg, GStreamer, bundled OpenH264, or a custom pure-Rust codec pipeline.
- Multiple source files, track reordering, multiple video/audio tracks, transitions, titles, overlays, crop, color work, effects, or arbitrary speed entry.
- Project save/open, relinking, autosave, crash recovery of edit decisions, background render queues, batch export, or cloud features.
- HDR guarantees, professional color-management guarantees, frame-step controls, SMPTE timecode, lossless/passthrough export, or keyframe-only fast export.
- App Store submission, notarization credentials, and automated Intel runtime verification when the required external accounts/hardware are unavailable.

## Completion Criteria

1. A packaged macOS app opens valid AVFoundation-readable MP4/MOV files without an installed or bundled FFmpeg dependency.
2. The user can scrub, split, delete, set 1x/2x/4x per clip, preview the edited sequence, and undo/redo edits without modifying the source.
3. Direct preview works for common files and an AVFoundation-generated proxy is used and cached when the webview cannot decode an otherwise supported source.
4. Export creates a playable H.264/AAC MP4 with the expected retained ranges, speed-adjusted duration, pitch-preserved audio, and orientation; video-only input remains video-only.
5. Progress, cancellation, native errors, destination safety, temporary-file cleanup, and unsupported media all have tested user-facing behavior.
6. Domain, Rust unit, AVFoundation integration, and browser UI tests pass; the Apple Silicon development/production smoke tests pass; a universal macOS artifact builds.
7. Tauri capabilities remain narrow, native `unsafe` code is isolated, and README documentation accurately states prerequisites, supported scope, commands, and limitations.
