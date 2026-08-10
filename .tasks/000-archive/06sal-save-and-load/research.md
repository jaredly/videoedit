# Research: Save and Load Project Files

## Summary

VideoEdit can add project persistence without changing its media or export architecture. The project file should be a small, versioned, UTF-8 JSON document containing a reference to the source video, the source identity recorded when the project is saved, the source duration, and the ordered clip decisions. Rust should continue to own native dialogs, paths, source inspection, validation, and disk writes; React should own only the loaded edit state and presentation state.

The recommended v1 format uses a distinct `.videoedit` extension while remaining plain, pretty-printed JSON. It records the source's canonical absolute path plus the same size/modification-time fingerprint already used by the media registry. On load, the backend should parse and validate the document, locate and re-inspect the source, reject a missing or changed source, authorize only that source for preview, register a fresh opaque media ID, and return the media descriptor with the saved clips. Project writes should go through a native save dialog on first save and replace the current project atomically on later saves.

Only durable editing decisions belong in the document. Runtime media/export IDs, preview and proxy paths, selected clip, playhead, volume, loading/errors, export progress, and undo/redo history should not be persisted. A loaded project starts a fresh history with the restored clips, selects the first clip when one exists, and starts playback at output time zero.

No user decision is required before planning. The brief does not require portable relative references, relinking, autosave, recovery, or embedding the video, so those should remain outside this task.

## Repository State

- The application is a Tauri 2 and React macOS editor. The native layer already owns dialogs, canonical filesystem paths, AVFoundation inspection, per-session media registration, exact asset-protocol scope, source fingerprinting, and export writes ([`commands/media.rs`](../../src-tauri/src/commands/media.rs), [`registry.rs`](../../src-tauri/src/media/registry.rs), [`paths.rs`](../../src-tauri/src/media/paths.rs)).
- The existing `serde` and `serde_json` Rust dependencies are sufficient for a typed project format; no frontend filesystem plugin or new persistence library is needed ([`Cargo.toml`](../../src-tauri/Cargo.toml)).
- The durable edit decisions are already compact and serializable: an ordered `Clip[]` with stable IDs, integer-microsecond source ranges, and speed restricted to 1x/2x/4x ([`types.ts`](../../src/domain/types.ts), [`clips.ts`](../../src/domain/clips.ts)). TypeScript and Rust independently validate the same range, ordering, ID, and speed invariants ([`clips.ts`](../../src/domain/clips.ts), [`validate.rs`](../../src-tauri/src/media/validate.rs)).
- `EditState` currently mixes durable state (`sourceDurationUs`, `clips`) with transient selection (`selectedClipId`). Selection changes do not enter history, which is another reason not to treat selection as project content ([`useEditorState.ts`](../../src/hooks/useEditorState.ts), [`history.ts`](../../src/domain/history.ts)).
- Media session state contains an opaque runtime `mediaId`, a source/proxy preview URL, loading/error state, and preview-export state. These values are only meaningful in the current process and must be reconstructed rather than serialized ([`useMediaSession.ts`](../../src/hooks/useMediaSession.ts), [`client.ts`](../../src/media/client.ts)).
- Opening a video currently creates a new one-clip edit state through an effect keyed only by source duration. A different source or loaded project with the same duration will not reset that effect, so persistence requires explicit editor initialization/replacement keyed by media identity rather than another duration-only effect ([`useEditorState.ts`](../../src/hooks/useEditorState.ts)).
- The editor currently considers any nontrivial clip layout to be "edits" when deciding whether to confirm source replacement. It has no concept of a project path or a saved checkpoint, so it cannot distinguish saved edits from unsaved changes ([`App.tsx`](../../src/App.tsx), [`clips.ts`](../../src/domain/clips.ts)).
- The README still describes the app as session-only, and the prior task explicitly excluded project save/open, relinking, autosave, and recovery. This task supersedes only the save/open limit ([`README.md`](../../README.md), [prior research](../06ra7-project/research.md), [prior plan](../06ra7-project/plan.md)).
- There is no repository-level `AGENTS.md`. Git history contains only the original brief commit; the implemented application and prior task artifacts are currently untracked, so the working tree and prior artifacts, not commit history, are the available source of design intent.

## Requirements Interpreted

### In scope

1. Save the current single-source edit as a local project file selected with a native save dialog.
2. Reuse the current project path for later saves in the same media session.
3. Open a project through a native open dialog and restore its referenced source and clip decisions.
4. Keep the source external and untouched; do not copy video bytes, preview proxies, or exports into the project.
5. Validate both the JSON document and referenced media before replacing the current editor session.
6. Track a saved checkpoint so the UI can identify unsaved edit changes and confirm before opening a video or project over them.
7. Preserve an intentionally empty timeline. The TypeScript domain permits deleting the final clip, even though export validation correctly rejects an empty clip list.
8. Expose Save Project and Open Project in the existing compact toolbar, with `Command-S` for Save Project. Export must remain a distinct action and icon.

### Out of scope

- Embedding or copying the source video into JSON.
- Multiple source files or a multi-track project model.
- Relinking a missing/moved source, searching by filename, or accepting a changed source.
- Portable project folders, relative-path fallback, macOS security-scoped bookmarks, or cloud references.
- Autosave, crash recovery, recent-project lists, project templates, background synchronization, or cross-device migration.
- Persisting playhead, clip selection, volume, preview-proxy choice, undo/redo history, export destinations, or in-progress jobs.
- Opening project documents from Finder through file associations; the in-app native picker is sufficient for this task.

## Durable State Boundary

Persist the minimum state required to reproduce an edit:

- Format marker and schema version.
- Canonical source video path.
- Source size and modification timestamp from the registered source fingerprint.
- Source duration in integer microseconds.
- Ordered clips with stable IDs, source bounds, and speed.

Do not serialize `MediaDescriptor` wholesale. Its `mediaId` is process-local, `previewPath` may later point to a cache proxy, and dimensions/audio can be derived by re-inspecting the referenced source. Do not serialize `EditState` wholesale either: `selectedClipId` is interaction state, and coupling the file schema directly to a frontend hook type would make future UI refactors into file-format migrations.

The project model and editor model should therefore be adjacent but distinct. A pure TypeScript restore function can construct an `EditState` from the freshly inspected duration and loaded clips, select the first clip or `null`, and validate the result before it enters history.

## Recommended JSON Format

Use a format-specific extension such as `recording.videoedit`, filtered as "VideoEdit project" in native dialogs. The content remains human-readable JSON:

```json
{
  "format": "videoedit-project",
  "version": 1,
  "source": {
    "path": "/Users/example/Movies/recording.mov",
    "sizeBytes": 48219304,
    "modifiedUnixNs": "1786183265123456789"
  },
  "timeline": {
    "sourceDurationUs": 12000000,
    "clips": [
      {
        "id": "00fefb85-3bbc-4a59-829e-bdce4ef93465",
        "sourceStartUs": 0,
        "sourceEndUs": 4000000,
        "speed": 1
      },
      {
        "id": "e4a42a0c-015d-44af-a79d-9fed17282e5e",
        "sourceStartUs": 7000000,
        "sourceEndUs": 12000000,
        "speed": 4
      }
    ]
  }
}
```

Format details:

- `format` prevents an unrelated JSON file from being mistaken for a project.
- `version` is the project schema version, independent of the application package version. Parse the envelope first, dispatch version 1 explicitly, and reject unsupported versions with a specific error rather than attempting a best-effort load.
- `modifiedUnixNs` should be a decimal string. The existing fingerprint uses Rust `u128`, while JavaScript cannot represent nanosecond epoch values exactly as numbers. The frontend does not need to parse this field.
- Microsecond times remain JSON integers and must fit both Rust `i64` and JavaScript's safe-integer range. This preserves the current transport/domain contract.
- Version 1 should require all named fields and reject malformed/unknown fields. Additive or semantic format changes should be handled by a later version and an explicit migration path.
- Pretty-print with stable field ordering and a trailing newline. This keeps files inspectable and makes fixture/golden tests useful.

An absolute path plus size/mtime is deliberately conservative. A path alone could silently bind edits to replacement media, while hashing an entire large video on each save/load would add substantial I/O. Size/mtime matches the source-change check already applied before preview/export. It may reject a byte-identical source whose timestamp changed; failing closed is preferable to applying time ranges to unverified media in v1.

## Native Persistence Boundary

Project file access belongs in Rust, following the existing media command pattern. A frontend filesystem plugin would expand Tauri capabilities, expose arbitrary path-based writes to the webview, and duplicate native source registration and validation.

Recommended command contracts are conceptually:

```text
open_project() -> LoadedProject | cancelled
save_project(media_id, clips) -> SavedProject | cancelled
```

`LoadedProject` should contain a fresh `MediaDescriptor`, project display metadata such as its filename, and the loaded clips. `SavedProject` should report the selected/current project filename or path for UI state. The frontend should never supply a project destination path: on first save, Rust opens the dialog; on subsequent saves, Rust reuses the project path associated with that registered media record.

The existing `MediaRecord` is the natural owner for an optional current project path. `open_media` creates a record without one, `open_project` creates a record associated with the opened project, and a successful first `save_project` attaches its chosen path. Keeping this association behind `mediaId` prevents the webview from turning the command into a general write primitive.

### Save sequence

1. Resolve the registered media record and reject a stale ID.
2. Re-fingerprint the source and reject it if it changed since registration.
3. Validate project clips against the registered source duration. This validation must allow zero clips; export's `validate_clips` must continue to require at least one.
4. If no project path is associated, show a native `.videoedit` save dialog with a source-derived filename. Cancellation changes nothing.
5. Normalize the selected parent and extension, construct the typed version 1 document using the registered canonical source path/fingerprint, and serialize it with `serde_json`.
6. Write a unique temporary file in the destination directory, call `sync_all`, and rename it over the destination only after the complete write succeeds. Remove the temporary file on failure so a prior valid project is never replaced by partial JSON.
7. Associate the project path with the media record only after the write succeeds and return saved-project metadata.

### Load sequence

1. Show a native open dialog filtered to `.videoedit`. Cancellation changes nothing.
2. Canonicalize/read the selected file and parse the format marker and version before decoding version-specific content.
3. Strictly validate the document, clip IDs/ranges/order/speeds, integer bounds, extension, and source duration. An empty clip list is valid.
4. Canonicalize the referenced `.mp4`/`.mov`, compare its current size/mtime to the stored fingerprint, and inspect it through the existing AVFoundation executor.
5. Require the freshly inspected duration to equal the persisted source duration and validate clips again against the fresh descriptor. A missing, changed, unsupported, or incompatible source fails the whole load.
6. Only after every check succeeds, authorize that exact source in the Tauri asset-protocol scope, register it with a fresh `mediaId` and the project path, and return the loaded project.

This order preserves the current editor if parsing or media validation fails. Registry mutation and asset authorization are commit steps, not partial progress during an attempted load.

## Frontend State Integration

The current duration-driven editor initialization is insufficient for project restore and already has an equal-duration source edge case. Refactor `useEditorState` to initialize or replace state explicitly for a media identity:

- Opening a raw video installs `createInitialState(media.durationUs)` as a fresh history.
- Opening a project installs a validated state built from `loaded.clips` and `loaded.media.durationUs` as a fresh history.
- Both operations reset selection and playback position. A project with no clips restores `{ clips: [], selectedClipId: null }`.
- Undo/redo begins empty after either operation; the project file is a snapshot, not an action log.

Project/session UI state should separately track the current project name/path metadata, save progress/error, and the last saved canonical clip snapshot. Dirty state should compare only persisted clip content with that checkpoint; selecting a clip or moving the playhead must not mark the document dirty. For a raw video that has never been saved, retain the current behavior of warning only after actual clip edits. After save/load, the saved checkpoint is clean, later clip operations are dirty, and undoing exactly back to the checkpoint is clean again.

Capture the clip snapshot when Save Project starts. On success, mark that exact snapshot as saved rather than copying the possibly newer current state after the native dialog/write returns. This keeps the editor dirty when the user makes another edit during an asynchronous save. Prevent overlapping saves and either disable session replacement while a save is pending or ignore a late completion whose `mediaId` no longer matches the open session.

Opening either another video or another project should use the same unsaved-change confirmation. A cancelled picker or failed load must leave media, clips, history, and the saved checkpoint unchanged. Saving must also leave edit/history state unchanged.

The toolbar needs separate, recognizable commands:

- Open Video for creating a new raw-media session.
- Open Project for restoring a project.
- Save Project, disabled only when no media is open or a save is running.
- Export, retaining its existing eligibility rules.

Use the Save icon for project persistence and a distinct export/output icon for rendered video so two different writes are not represented by the same symbol. Add `Command-S` for Save Project; existing editing shortcuts should remain unchanged.

## Validation and Error Behavior

Project parsing is an untrusted boundary even for a user-selected local file. Rust must reject:

- Invalid JSON, wrong format marker, unsupported version, missing or unknown fields, and incompatible field types.
- Empty/duplicate clip IDs, unsafe or negative timestamps, ranges shorter than `MIN_CLIP_DURATION_US`, out-of-order/overlapping/out-of-bounds clips, and speeds outside 1/2/4.
- A source duration that differs from the inspected source, even if clip ranges happen to fit.
- A missing/unreadable source, unsupported extension, fingerprint mismatch, protected/unplayable/unexportable media, or failed exact asset scope authorization.
- An invalid project extension/destination, unwritable directory, serialization/write/sync/rename failure, or stale runtime media ID.

Return structured, actionable command errors such as invalid project, unsupported project version, missing project source, changed source, and project I/O failure. Loading errors should mention the referenced source path where useful, because v1 has no relink flow. Error messages must not imply that the source or existing project was modified.

The backend should share clip-range validation between export and project persistence while parameterizing the empty-list rule. Copying the invariant logic into a second independent validator would make future domain changes easy to apply inconsistently.

## Alternatives Considered

### Serialize the frontend's entire state

This is initially smaller but would persist process-local IDs, cache URLs, selection, progress, and hook implementation details. It also provides no trusted source re-registration path. A dedicated project schema is more stable and no larger in meaningful terms.

### Read and write JSON in the webview

Tauri filesystem/dialog plugins could do this, but they would require new capabilities and still need Rust commands to inspect, fingerprint, scope, and register the source. Keeping the whole transaction native preserves the existing narrow filesystem boundary.

### Save only a source path and clips

This can silently apply edits to a different file later placed at the same path. Recording and checking the existing fast fingerprint plus duration makes that failure explicit with negligible save cost.

### Store relative paths or macOS bookmarks

Relative paths improve portability when a project folder moves, and security-scoped bookmarks help sandboxed apps follow moved files. The current app is not using an App Sandbox entitlement, and neither portability nor relinking is requested. Both options introduce resolution/fallback rules and format data not needed for a local v1. The format can add a new source-reference variant in a later schema version.

### Hash or embed the source video

A content hash is stronger identity but requires reading potentially large media on every save/load; embedding base64 video makes the JSON enormous and contradicts the requested source reference. Neither is justified for this task.

### Use browser storage instead of project files

Local storage or IndexedDB cannot satisfy user-selected portable files and still needs a native strategy for reopening the source. It is suitable only for a future autosave/recovery feature.

## Compatibility and Migration

- There are no existing project files to migrate. Version 1 can begin with the minimal schema above.
- File format versioning must be independent from the app version so application releases that do not change persistence can continue reading version 1.
- A future reader can dispatch older versions into a current in-memory model. A v1 app should reject newer versions rather than ignore data it does not understand.
- Retaining stable clip IDs makes existing project clips compatible with the current React keys, selection logic, and Rust uniqueness validation.
- Existing project files remain platform/path specific. Moving or copying source media is intentionally an error until a later relink/portable-reference task defines behavior.
- The README's session-only/project-files limit should be updated after implementation, while the existing single-source and macOS-only limits remain accurate.

## Testing and Verification

### Rust tests

- Serialize a deterministic version 1 fixture and deserialize it back, including spaces and non-ASCII source/project filenames.
- Load an intentionally empty timeline and mixed split/delete/1x/2x/4x clips.
- Reject wrong markers, unknown versions/fields, malformed JSON, duplicate IDs, invalid ranges/order/speeds, unsafe integers, and duration mismatches.
- Reject missing and fingerprint-changed sources without registering a media record.
- Verify a successful load registers a fresh media ID, associates the project path, and returns freshly inspected metadata.
- Verify first-save cancellation leaves no project association and a successful first save establishes the path used by a later save.
- Inject write/rename failure and confirm an existing valid project remains unchanged and temporary files are cleaned up.
- Keep export's empty-list rejection while allowing empty project timelines.

### Frontend tests

- Open a project and restore exact clip ranges/speeds, a fresh history, first-clip selection, and a zero playhead.
- Restore an empty timeline and keep export disabled.
- Replace a current source with a different equal-duration source/project and verify the old edit state cannot survive.
- Save a raw-video session, mark it clean, edit it, mark it dirty, and return to clean after undoing to the saved snapshot.
- Edit while a save is pending and verify only the submitted snapshot becomes the saved checkpoint; reject a second concurrent save and ignore stale-session completion.
- Confirm before replacing dirty work, and preserve the complete current session on picker cancellation, invalid project, missing source, or save failure.
- Verify Open Video, Open Project, Save Project, Export, and `Command-S` have distinct accessible behavior.
- Extend the injected/demo client so browser tests do not depend on native dialogs while exercising the same loaded/saved payloads.

### Final verification

- `pnpm test`
- `pnpm build`
- `pnpm test:e2e`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Native smoke test: open a source, split/delete/change speed, save, make another edit, save again, open another source, reopen the project, preview, and export.
- Native failure smoke test: move or modify the referenced source and confirm project load fails without replacing the open editor.

## Design Decisions

### Decisions made

#### Use a versioned `.videoedit` JSON document

Rationale: a distinct extension makes native filtering and later document association unambiguous, while JSON keeps the state inspectable and directly supported by existing dependencies.

Implementation consequence: add a strict version 1 Rust schema with a format marker, pretty serialization, and explicit unsupported-version errors.

#### Persist source identity and clip decisions only

Rationale: these are the minimum durable inputs needed to reconstruct and export the edit. Runtime IDs, preview/cache data, selection, playback, history, and jobs are session implementation details.

Implementation consequence: create a project model separate from `MediaDescriptor` and `EditState`; restore transient state to deterministic defaults.

#### Reference the canonical absolute source path with size/mtime and duration

Rationale: this reuses the application's established fast source-change contract and prevents silently loading edits against replacement media without reading and hashing an entire video.

Implementation consequence: save the registered path/fingerprint, encode nanosecond mtime as a decimal string, and fail load when the source is missing or differs. Relinking and portable paths remain future work.

#### Keep project I/O, source resolution, and registration in Rust

Rationale: Rust already owns exact filesystem scope, native dialogs, source inspection, and media records. Splitting project reads/writes into the webview would broaden capabilities and fragment one transaction across trust boundaries.

Implementation consequence: add narrow open/save commands, associate an optional project path with the native media record, and return only typed loaded/saved results.

#### Validate before replacing the current session

Rationale: malformed JSON or unavailable media must not destroy a usable open edit.

Implementation consequence: parse, fingerprint, inspect, and validate fully before asset authorization, registry insertion, or React state replacement; cancellation and errors preserve the old session.

#### Write projects atomically

Rationale: an interrupted or failed save must not corrupt the last valid snapshot.

Implementation consequence: serialize to a unique same-directory temporary file, sync it, rename only on success, and clean up on failure.

#### Restore a project as a fresh editor history

Rationale: a project snapshot records editing decisions, not the previous process's interaction log.

Implementation consequence: explicitly replace editor state by media identity, select the first clip, reset playback to zero, and initialize empty undo/redo stacks. Empty timelines remain valid.

#### Track dirty state against saved clip content

Rationale: `hasEdits` describes deviation from the original video, not whether work has been saved; selection and playhead changes also must not dirty a project.

Implementation consequence: keep a canonical saved clip snapshot/signature, mark it after successful save/load, compare only persistent content, and share one unsaved-change confirmation for Open Video and Open Project.

#### Keep relinking, autosave, and portable references out of v1

Rationale: the brief asks for explicit local save/load with a source reference. These workflows each require additional policy and UI that are not prerequisites for reliable project files.

Implementation consequence: missing, moved, or changed sources produce actionable load errors; no recovery or fallback path is added in this task.
