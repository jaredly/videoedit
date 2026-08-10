# Plan: Save and Load Project Files

## Goal

Add explicit save/open support for local VideoEdit project files. A project is a versioned, pretty-printed `.videoedit` JSON snapshot containing the canonical external source-video reference, its size/modification-time identity, its duration, and the ordered clip decisions. Loading must revalidate and register the source before replacing the editor; saving must be atomic and must never modify or embed the source video.

Implementation is complete when a user can open a video, edit or empty its timeline, save the project, continue editing, save the updated snapshot to the same path, open another session, and reload the project with the exact saved clips. Invalid JSON, unsupported versions, unavailable/changed sources, cancelled dialogs, and failed writes must preserve the current session and any prior valid project file.

## Implementation Principles

- Keep native dialogs, source paths/fingerprints, JSON parsing, validation, exact asset scope, media registration, and project writes in Rust.
- Keep the file schema separate from both `MediaDescriptor` and frontend `EditState`; persist clips but not selection, playback, history, preview/export jobs, or cache paths.
- Use an explicit media-identity reset/restore path in React. Do not initialize editor state only from source duration.
- Treat an empty clip list as a valid project snapshot while preserving export's existing non-empty requirement.
- Track dirty state from persistent clip content and the exact snapshot submitted to the last successful save.
- Fully validate a load before committing native registry or frontend session state.
- Do not add filesystem plugins, broad Tauri capabilities, embedded media, relinking, autosave, or portable reference resolution.

## Phase 1: Define and Verify the Project Format

### Files and modules

- Add `src-tauri/src/media/project.rs` for the versioned document schema, parsing/serialization, project-path normalization, and atomic file installation.
- Update `src-tauri/src/media/mod.rs` to expose the project module.
- Update `src-tauri/src/media/model.rs` with only the command response types shared across native/frontend transport, such as loaded/saved project metadata.
- Refactor `src-tauri/src/media/validate.rs` so shared clip validation can allow an empty list for projects while `validate_clips` continues to require clips for export.
- Extend `src-tauri/src/media/error.rs` with stable project-specific errors/codes.
- Reuse or extend path helpers in `src-tauri/src/media/paths.rs` where project destination and same-directory temporary-file logic belongs.

### Work

1. Define strict version 1 structs for:
   - `format: "videoedit-project"` and `version: 1`.
   - `source.path`, `source.sizeBytes`, and decimal-string `source.modifiedUnixNs`.
   - `timeline.sourceDurationUs` and ordered `timeline.clips`.
2. Parse a small envelope first so wrong markers and unsupported versions receive distinct errors before version-specific deserialization. Use strict required fields and reject unknown fields for v1.
3. Keep modification nanoseconds as a decimal string in JSON and convert it explicitly to/from the existing Rust `u128` fingerprint without sending it through JavaScript.
4. Enforce positive JavaScript-safe source duration/time integers, unique non-empty clip IDs, ordered non-overlapping in-bounds ranges, `MIN_CLIP_DURATION_US`, and speeds 1/2/4. Permit zero project clips.
5. Serialize with deterministic field order, pretty indentation, and a trailing newline.
6. Validate `.videoedit` destinations by canonicalizing the parent while allowing a not-yet-created file. Generate a unique hidden temporary path in the same directory.
7. Implement atomic write installation: create/write the temporary file, `sync_all`, rename it over the destination only after success, and remove the temporary file on every failure path. Preserve an existing destination when serialization, writing, syncing, or installation fails.
8. Keep pure document and path operations independent of Tauri dialogs so they can be unit-tested with temporary directories.

### Error cases

- Invalid JSON, wrong format marker, unsupported version, missing/unknown fields, wrong field types, invalid decimal modification time, unsafe/overflowing integers, and malformed clips.
- Missing parent, incorrect extension, directory used as a destination, unwritable path, partial write, sync failure, rename failure, and stale temporary files.
- Empty clips accepted by project validation but rejected by the existing export entry point.

### Tests and validation

- Add Rust unit tests beside the project/validation/path modules for deterministic v1 serialization and round-trip parsing.
- Cover empty and mixed-speed timelines, spaces and non-ASCII paths, strict schema failures, fingerprint string conversion, safe-integer bounds, every clip invariant, and format/version rejection.
- Verify atomic replacement preserves the previous bytes on a forced failure and removes its temporary file.
- Retain and extend validation tests proving export still rejects an empty timeline.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` and focused `cargo test --manifest-path src-tauri/Cargo.toml media::` (or narrower valid single-filter commands supported by the final module layout).

### Exit gate

Do not add native commands until project documents can be round-tripped and rejected deterministically without Tauri or AVFoundation state.

## Phase 2: Integrate Native Open/Save Transactions

### Files and modules

- Add `src-tauri/src/commands/project.rs` for `open_project` and `save_project`.
- Update `src-tauri/src/commands/mod.rs` and `src-tauri/src/lib.rs` to expose/register the commands.
- Update `src-tauri/src/media/registry.rs` to associate an optional project path with each media record and guard concurrent project saves per media session.
- Update `src-tauri/src/commands/media.rs` for the revised media registration signature when a raw video has no project association.
- Use `src-tauri/src/media/asset.rs`, `executor.rs`, `paths.rs`, `project.rs`, and `validate.rs` for source inspection and validation rather than duplicating their behavior.
- Use the checked-in sources under `src-tauri/tests/fixtures/` for native project-load integration tests.

### Work

1. Add serializable command results matching:
   - `open_project() -> Option<LoadedProject>` containing a fresh `MediaDescriptor`, project display metadata/path, and saved clips.
   - `save_project(media_id, clips) -> Option<SavedProject>` containing the established project metadata/path.
2. Extend `MediaRecord` with `project_path: Option<PathBuf>`. Raw `open_media` registrations set it to `None`; project loads and successful first saves set it to the canonical project destination.
3. Add a per-media project-save guard. Reject overlapping native saves, release the guard on success, cancellation, and every error, and never hold the registry mutex across a native dialog, source inspection, or disk I/O.
4. Implement first save:
   - Resolve the registered record and capture its media/session identity.
   - Re-fingerprint the source and reject a change.
   - Validate the submitted clips with the project-empty policy.
   - Show a native `.videoedit` save dialog using a source-derived name when the record has no project path.
   - Build the v1 document from the registered canonical source path, recorded fingerprint, descriptor duration, and submitted clips.
   - Atomically install it and attach the project path only after success.
5. Implement subsequent save by reusing the associated project path without presenting another picker, while repeating source and clip validation before every write.
6. Implement load as a transaction:
   - Show the native `.videoedit` open dialog and parse/validate the selected document.
   - Canonicalize its referenced MP4/MOV and compare the current size/mtime with the document fingerprint.
   - Inspect it on the existing AVFoundation executor, require the inspected duration to match the document, and revalidate clips against the fresh duration.
   - Re-fingerprint the source immediately before commit and reject it if it no longer matches the document.
   - Create a fresh UUID-backed `MediaDescriptor`.
   - Only after all checks pass, authorize the exact source for the asset protocol, register it with the opened project path, and return the loaded payload.
7. Map project format/version/source/I/O failures to structured command codes and actionable messages. Picker cancellation returns `None`, not an error.
8. Keep source media and existing project files unchanged on every failure. Do not expose a generic frontend-controlled project write path or broaden capabilities in `src-tauri/capabilities/default.json`.

### Error cases

- Stale media ID, project-save conflict, poisoned registry lock, picker cancellation, invalid picker path, source missing or changed after registration, and source changed between document validation and registration.
- Malformed/unsupported project, unsupported source extension, protected/unplayable/unexportable source, duration mismatch, failed asset authorization, and registry insertion failure.
- First-save failure must not associate a path; later-save failure must keep the prior association and valid file.

### Tests and validation

- Add registry tests for raw/project registration, project-path attachment after success only, save conflict, and guard cleanup.
- Exercise command-independent load/save helpers with the real AVFoundation fixture and temporary project paths: save, inspect JSON, reload, compare fresh descriptor and exact clips.
- Verify missing and modified sources fail before new registry state is committed.
- Verify an empty timeline saves/loads but cannot be exported.
- Verify spaces and non-ASCII project/source paths.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, and `cargo test --manifest-path src-tauri/Cargo.toml`.

### Exit gate

The native layer must be able to save and reload a fixture-backed project through testable path-based helpers before frontend state is connected to the new commands.

## Phase 3: Add Frontend Project and Restore State

### Files and modules

- Update `src/domain/types.ts` with typed loaded/saved project transport payloads and project display metadata.
- Update `src/domain/clips.ts` with a pure loaded-state constructor and canonical persistent clip snapshot/signature helper.
- Extend `src/domain/clips.test.ts` for restore, empty timeline, validation, and signature behavior.
- Update `src/media/client.ts` with native `openProject`/`saveProject` methods and an in-memory demo implementation.
- Refactor `src/hooks/useEditorState.ts` to explicitly initialize/replace state and history by media identity.
- Update `src/hooks/useMediaSession.ts` to manage current project metadata, project loading/saving state, saved checkpoint, and project errors while preserving preview behavior.
- Update `src/hooks/useEditedPlayback.ts` and its tests so a new media identity resets playback state and seeks to output time zero.
- Update `src/App.tsx` to coordinate transactional media/editor replacement and saving.

### Work

1. Add frontend wire types that exactly match Rust camelCase payloads. Keep project file internals such as fingerprint values out of the frontend response unless needed for display.
2. Add a pure restore constructor that accepts fresh source duration and loaded clips, validates them with the TypeScript domain rules, selects the first clip or `null`, and supports a valid empty timeline.
3. Add a stable persistent snapshot/signature over ordered clip `id`, `sourceStartUs`, `sourceEndUs`, and `speed` only. Exclude selection and all playback/session state.
4. Replace `useEditorState(sourceDurationUs)`'s duration effect with explicit operations for:
   - Starting a raw source with `createInitialState` and a fresh history.
   - Restoring loaded clips for a new media ID and a fresh history.
   - Clearing state when no media is installed.
5. Ensure replacing a source/project with another equal-duration source cannot preserve the old clips. Reset undo/redo, selection, playhead, playing state, and underlying video position on media identity changes.
6. Extend the client abstraction with native invoke calls. Make the `?demo=1` client store one in-memory saved snapshot so browser tests can save, edit further, and reload without filesystem dialogs.
7. Track current project metadata and checkpoint in the session layer:
   - Raw source begins with no saved project; it is dirty only after `hasEdits` becomes true.
   - Successful load starts clean at the loaded clip snapshot.
   - Successful save marks the exact submitted snapshot clean.
   - Undoing/redoing to/from that snapshot updates dirty state by content.
8. Capture `mediaId` and the clip snapshot at save start. Reject/disable a second save, and ignore a late result if the open media ID changed. If edits occur while save is pending, the submitted snapshot becomes the checkpoint and the newer state remains dirty.
9. Make open-video and open-project flows share one unsaved-change confirmation. Commit the returned media session and editor restore together only after success; cancellation or error retains media, clips, history, playback, project metadata, and checkpoint.
10. Surface structured project errors in state without replacing an open editor. Clear stale errors on a new successful operation or explicit dismissal.

### Error cases

- Equal-duration replacement, empty restored timeline, invalid loaded clips despite native validation, cancelled open/save, rejected native invoke, second concurrent save, edits during save, and late completion for an obsolete media ID.
- Selection-only changes must not dirty; raw untouched media must not prompt; saved edits must not prompt; dirty saved projects must prompt.
- Project load failure while media is open must not fall through to the empty editor or replace its preview URL.

### Tests and validation

- Add domain tests for restored state, first selection, empty state, invalid payload rejection, and selection-insensitive signatures.
- Add hook/component coverage for raw initialization, project restore, equal-duration replacement, fresh history, playback reset, and empty timeline.
- Test clean/dirty transitions across save, edit, undo, redo, selection, load, and raw media.
- Use deferred promises to test edits during save, duplicate save suppression, and stale-session completion.
- Verify cancellation and every project error leave the prior session intact.
- Run `pnpm test` and `pnpm build`.

### Exit gate

Before changing the toolbar, tests must prove that session replacement, dirty checkpoints, and save races work through the injected client API.

## Phase 4: Build the Project Workflow UI and Browser Coverage

### Files and modules

- Update `src/components/EditorToolbar.tsx` with distinct Open Video, Open Project, Save Project, Undo, Redo, and Export commands.
- Add `src/components/ProjectErrorDialog.tsx` only if the existing layout cannot provide a clear, dismissible project-error surface without crowding the toolbar.
- Update `src/App.tsx` for toolbar commands, accessible labels/tooltips, project title/dirty marker, and `Command-S`.
- Update `src/styles.css` to preserve compact toolbar dimensions and prevent title/control overlap at the 900px minimum width.
- Expand `src/App.test.tsx` for the complete project workflow and errors.
- Extend `tests/e2e/editor.spec.ts` and update intentional screenshot baselines under `tests/e2e/editor.spec.ts-snapshots/`.

### Work

1. Give Open Video, Open Project, Save Project, and Export distinct Lucide icons and accessible names. Reserve the Save icon for the project command and use an output/download icon for export.
2. Show the project filename when one exists, retain the source filename context, and expose a restrained dirty marker without allowing long names to resize the toolbar.
3. Keep Save Project available for any open media, including an unedited raw source or empty timeline, and disable it only when no session exists or a save is pending. Preserve Export's non-empty and active-export rules.
4. Show saving state without shifting control dimensions. Keep open/session-replacement commands disabled during save unless stale-completion protection is proven sufficient and covered.
5. Add `Command-S` outside editable controls, prevent the browser default, and route it through the same save operation as the toolbar. Preserve plain `S` split and Command-Z/Command-Shift-Z undo/redo behavior.
6. Present actionable open/save errors in a focused dismissible surface while leaving the current workspace visible. Do not use the export completion dialog for project failures.
7. Extend the demo/E2E workflow: open demo video, create mixed edits, save project, alter the timeline, reload the saved project, verify exact restoration and clean state, then confirm export still works.
8. Re-run visual checks at 900x620 and 1180x760. Update screenshot baselines only for intended toolbar/title/error changes and inspect them for text clipping, overlap, and stable controls.

### Error cases

- Long/non-ASCII project and source names, saving label width, dirty marker visibility, disabled command tooltips, keyboard shortcuts while a control owns focus, and errors at the minimum window size.
- Confirmation cancellation, native picker cancellation, failed project load over an open workspace, save failure after a prior valid save, and empty-timeline restore.

### Tests and validation

- Extend `App.test.tsx` to verify calls/payloads, exact restored clips, current project name, clean/dirty marker, confirmation behavior, `Command-S`, empty timeline, save races, and error dismissal.
- Preserve the existing edit, preview, export, and keyboard behaviors in the same suite.
- Run `pnpm test`, `pnpm build`, and `pnpm test:e2e`.
- Inspect updated Playwright screenshots for both configured window sizes rather than accepting baselines without review.

### Exit gate

The browser demo must exercise save/edit/reload and the minimum-width toolbar must remain usable before documentation and native smoke testing.

## Phase 5: Document, Harden, and Verify End to End

### Files and modules

- Update `README.md` with project save/load behavior, the `.videoedit` JSON format at a user-facing level, source-reference requirements, and revised limits.
- Update any touched inline fixture/test documentation only when needed to explain project fixtures or generated snapshots.
- Do not change Tauri capabilities unless implementation proves an exact permission is required; native command I/O should need none.

### Work

1. Remove the session-only/no-project statement while retaining macOS-only, single-source, external-media, codec, and export limitations.
2. Document that project files reference but do not contain the source; moving, changing, or deleting the source prevents v1 load because relinking is not implemented.
3. Document `.videoedit` as plain versioned JSON without promising forward compatibility beyond explicit schema handling.
4. Audit the final schema against the research example and ensure field names, version checks, fingerprint semantics, empty-timeline behavior, and transient-state exclusions match.
5. Audit every command failure/cancellation path for registry-save-guard cleanup, unchanged current frontend session, unchanged source, previous-project preservation, and temporary-file cleanup.
6. Confirm no broad filesystem/plugin capability, source copy, proxy path, export state, playhead, selection, or undo history entered the project format.
7. Run a native smoke workflow in the Tauri app:
   - Open a fixture/source, split/delete/change speed, save a new project, inspect its JSON, edit again, and save to the same path.
   - Open another video/project, reload the saved project, verify clip geometry/playback, and export it.
   - Save and reload an empty timeline.
   - Cancel first save/open and verify no state change.
   - Modify or move the referenced source and verify load fails without replacing the open editor.

### Final validation

- `pnpm test`
- `pnpm build`
- `pnpm test:e2e`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- `pnpm tauri build` or the established packaging smoke command if native source changes require a bundled-app verification.

## Out of Scope

- Embedding/copying source videos or proxy media into projects.
- Multiple source files, multiple tracks, or changes to the existing edit/export model.
- Relative-path fallback, project-folder portability, content hashing, moved-file search, or relinking UI.
- macOS security-scoped bookmarks, App Sandbox migration, cloud paths, or cross-device synchronization.
- Autosave, crash recovery, recent-project lists, templates, Save As, Finder document associations, or opening a project passed on process launch.
- Persisting selection, playhead, volume, preview selection/cache data, undo/redo history, export destination/status, or active jobs.
- Broad filesystem permissions or frontend-controlled arbitrary project destinations.

## Completion Criteria

1. Saving an open raw source or loaded project produces a valid version 1 `.videoedit` JSON document containing only the canonical source reference/fingerprint, duration, and clips; the source is neither embedded nor modified.
2. First save uses a native picker, later saves reuse the associated path, and atomic replacement preserves the prior project on failure.
3. Loading re-fingerprints and re-inspects the referenced source, returns a fresh media ID, restores exact clips including an empty timeline, selects deterministically, resets playback/history, and authorizes only the exact preview source.
4. Malformed/unsupported projects and missing/changed/unsupported sources fail with actionable errors and leave the current native/frontend session unchanged.
5. Dirty state reflects persisted clip content, ignores selection/playback, returns clean after undoing to the checkpoint, and remains dirty for edits made while a save is pending.
6. Open Video, Open Project, Save Project, Export, and `Command-S` are distinct, accessible, stable at minimum window size, and covered by unit/component/E2E tests.
7. Existing edit, preview, export, cancellation, narrow-capability, and packaging behavior remains intact, all listed checks pass, and README limits match the implemented project behavior.
