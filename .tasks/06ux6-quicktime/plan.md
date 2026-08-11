# Plan: Configurable Export Profiles and QuickTime Playback Control

## Goal

Replace the single hard-coded H.264/MP4 export path with a configurable export
modal backed by native profile discovery. Users will be able to compare five
tested AVFoundation codec/container profiles using either preserved retimed
cadence or an export-wide 60 fps ceiling. QuickTime MOV profiles will carry the
macOS 15 full-frame-rate playback-intent metadata, and H.264/MOV with `Max 60
fps` will be the recommended default.

The work must preserve the existing timeline retiming, annotations, audio,
progress, cancellation, notifications, destination safety, and preview-cache
behavior while making the native exporter ready for an additional backend in a
future task.

## Implementation Principles

- Treat a format as a backend-owned codec/container profile. The frontend must
  submit opaque profile IDs and must not construct AVFoundation preset or file
  type values.
- Keep cadence as a separate, closed setting: `preserve` or `max-60`.
- Validate profile compatibility at the native boundary and again against the
  constructed composition before exporting.
- Bind save-panel authorization to the normalized destination and exact export
  settings, then consume that authorization once when the export starts.
- Keep preview proxies on a private H.264/MP4 definition that is absent from
  the user-visible catalog.
- Preserve the current one-export-per-media lifecycle. Comparison is sequential
  through `Export another`; this task does not introduce a queue.
- Land the native behavior and contract before the frontend workflow so every
  later phase consumes a tested interface.

## Phase 1: Establish the Native Export Domain and Backend Boundary

### Files and modules

- `src-tauri/src/media/model.rs`
- `src-tauri/src/media/export.rs` (move/split)
- `src-tauri/src/media/export/mod.rs` (new)
- `src-tauri/src/media/export/avfoundation.rs` (new)
- `src-tauri/src/media/mod.rs`
- `src-tauri/Cargo.toml`
- `.cargo/config.toml`
- `src-tauri/tauri.conf.json`
- `src-tauri/src/media/asset.rs` if its macOS support comments name the old floor

### Work

1. Add serializable native models for:
   - `ExportCadence` with stable `preserve` and `max-60` wire values.
   - `ExportSettings { profile_id, cadence }`.
   - A returned export-profile capability containing the stable ID, backend ID,
     label, extension, container/video/audio labels, playback-intent capability,
     and supported cadence values.
   - A catalog response that identifies one recommended profile and cadence.
2. Keep request enums closed and reject unknown values through Serde rather
   than accepting arbitrary strings deeper in the exporter.
3. Split the current exporter into:
   - shared profile resolution, catalog, dispatch, cancellation, progress, and
     temporary-file lifecycle in `media/export/mod.rs`;
   - the existing composition and `AVAssetExportSession` work in
     `media/export/avfoundation.rs`.
4. Represent AVFoundation profiles with a private exhaustive enum/match that
   owns preset, file type, extension, codec expectations, audio expectations,
   metadata policy, and supported cadence. Do not expose preset names in the
   request model.
5. Add a separate internal preview definition so preview generation can call
   the refactored exporter without appearing in the public catalog.
6. Initially route the refactored implementation through behavior equivalent
   to the current export so this structural phase does not mix module movement
   with codec/cadence changes.
7. Enable the `objc2-av-foundation` metadata features required for mutable
   metadata items and metadata identifiers.
8. Raise both deployment declarations to macOS 15.0:
   - `MACOSX_DEPLOYMENT_TARGET` in `.cargo/config.toml`;
   - `minimumSystemVersion` in `src-tauri/tauri.conf.json`.
9. Update stale source comments that explicitly describe macOS 13 support.

### Error cases

- Duplicate profile IDs, missing recommended defaults, or a recommended
  cadence unsupported by its profile must fail catalog construction tests.
- Unknown backend-qualified IDs must resolve to an invalid-input error before
  an export session is created.
- Non-macOS builds must retain a compile-safe unsupported-platform path for the
  public export API.

### Tests and validation

- Add unit tests for stable profile/cadence serialization and rejection of
  unknown values.
- Add table-driven catalog tests for unique IDs, backend qualification,
  extensions, supported cadence values, and exactly one valid recommendation.
- Verify the internal preview definition is not returned by the catalog.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`.
- Run `cargo test --manifest-path src-tauri/Cargo.toml` and ensure the existing
  exporter tests still pass after the module split.

### Exit gate

The backend boundary, request/capability models, and macOS 15 build floor exist,
while the refactored default path still produces the same output as before.

## Phase 2: Implement and Verify the AVFoundation Profile Matrix

### Files and modules

- `src-tauri/src/media/export/mod.rs`
- `src-tauri/src/media/export/avfoundation.rs`
- `src-tauri/src/media/model.rs` if output capability details need adjustment
- `src-tauri/src/media/paths.rs` for extension-preserving temporary paths

### Work

1. Define the five public AVFoundation profiles exactly as researched:
   - `avfoundation.h264-mp4`: Highest Quality, MPEG-4, H.264/AAC.
   - `avfoundation.h264-mov`: Highest Quality, MOV, H.264/AAC.
   - `avfoundation.hevc-mp4`: HEVC Highest Quality, MPEG-4, HEVC/AAC.
   - `avfoundation.hevc-mov`: HEVC Highest Quality, MOV, HEVC/AAC.
   - `avfoundation.prores422-mov`: ProRes 422 LPCM, MOV, ProRes 422/LPCM.
2. Mark both cadence modes supported for every initial profile, and recommend
   `avfoundation.h264-mov` with `max-60`.
3. Create the export session from the resolved private profile definition. Use
   the profile's AVFoundation file type and verify that the preset is compatible
   with the composition and the file type is in `supportedFileTypes` before
   starting work.
4. Implement one cadence decision path shared by plain and annotated exports:
   - For `preserve`, retain the current source-derived timing.
   - For `max-60`, derive the shortest effective retimed interval from the
     source track's positive, valid `minFrameDuration` and every retained clip
     speed.
   - If effective cadence is at or below 60 fps, leave timing source-derived so
     24, 30, 45, and 60 fps outputs are not upsampled.
   - If it exceeds 60 fps, or timing is invalid/indefinite, reuse the annotation
     composition or create a plain video composition and set frame timing to
     1/60 with an invalid source timing track ID.
5. Apply the cadence decision to the whole composition. Document in the code
   near the decision that mixed-speed timelines use one export-wide frame
   duration when any segment exceeds the ceiling.
6. Attach one UInt8 playback-intent metadata item with value `1` to all MOV
   profiles. Omit it for MP4 profiles. Treat inability to construct the required
   MOV metadata on the supported platform as a profile/export error.
7. Preserve the current orientation, dimensions, transforms, timeline duration,
   audio scaling, annotation rendering, progress, cancellation, and atomic
   destination replacement for every profile.
8. Make temporary export destinations retain the validated final extension so
   AVFoundation receives an `.mp4` or `.mov` temporary path as appropriate.
9. Extend abandoned user-export cleanup to recognize both MP4 and MOV temporary
   artifacts. Keep preview pruning MP4-specific.
10. Route preview generation through the private H.264/MP4 definition, using
    the internal `max-60` policy for high-rate proxies without changing cache
    keys, MIME assumptions, or the user catalog.

### Error cases

- Reject profiles whose preset is incompatible with the constructed asset.
- Reject an output file type not advertised by the selected session.
- Reject a destination extension that disagrees with the selected profile.
- Surface export-session construction and metadata creation failures without
  leaving a partial destination or orphaned temporary file.
- Treat invalid or indefinite source timing conservatively by applying the 60
  fps composition for `max-60`; do not divide by invalid clip speeds.
- Preserve the pre-existing destination when export, cancellation, or final
  rename fails.

### Tests and validation

- Extend native inspection helpers to read:
  - encoded video media subtype (`avc1`, `hvc1`, or `apcn`);
  - audio subtype (AAC or LPCM where audio is present);
  - nominal/observed video cadence;
  - movie playback-intent metadata and its UInt8 value;
  - duration, dimensions, and transform.
- Add a table-driven integration test for all five profiles in both cadence
  modes using the checked-in 4x fixture. Assert declared codec/container/audio,
  approximately 120 fps for preserve, no more than 60 fps for max-60, intent
  `1` for MOV, and no intent for MP4.
- Add lower-rate cadence cases proving `max-60` does not force 24/30/45 fps
  content to 60 fps.
- Exercise annotations for H.264, HEVC, and ProRes families in preserve and cap
  paths, including burned-in pixel assertions.
- Adapt and retain existing portrait, audio speed/cutoff/silence/alignment,
  cancellation, destination preservation, and cleanup coverage with explicit
  settings and matching extensions.
- Add cleanup tests covering abandoned `.mp4` and `.mov` export temporaries and
  confirming preview cleanup remains MP4-only.
- Run `cargo test --manifest-path src-tauri/Cargo.toml` on macOS 15 or newer.

### Exit gate

Every declared profile produces its promised encoded media, both cadence modes
behave as specified, and MOV/MP4 metadata behavior is asserted from the output
file rather than inferred from the requested settings.

## Phase 3: Expose Capabilities and Secure Profile-Aware Destinations

### Files and modules

- `src-tauri/src/commands/media.rs`
- `src-tauri/src/lib.rs`
- `src-tauri/src/media/model.rs`
- `src-tauri/src/media/registry.rs`
- `src-tauri/src/media/paths.rs`
- `src-tauri/src/media/export/mod.rs`
- associated Rust unit and command tests

### Work

1. Add and register `list_export_profiles(media_id)`. Return the native catalog,
   filtering profiles for the current platform/source asset where practical;
   retain final composition compatibility checks at export start.
2. Add `ExportSettings` to both `choose_export_path` and `start_export` so the
   same resolved profile controls the save-panel filter, suggested filename,
   path validation, authorization, and actual export.
3. Generate stable profile/cadence suffixes in suggested filenames, including
   the selected profile extension. Keep Unicode source basenames intact and
   sanitize only characters that are invalid for a filename.
4. Make destination validation profile-aware:
   - accept `.mp4` only for MP4 profiles and `.mov` only for MOV profiles;
   - compare extensions case-insensitively;
   - reject the source path and directories;
   - retain the current normalized-path protections.
5. Replace the registry's path-only authorization set with one-shot records
   keyed by normalized destination and the exact `ExportSettings` value.
   Consume the record atomically in `start_export` before spawning native work.
6. Keep the existing one-active-export-per-media guard and existing export ID,
   progress event, cancellation, notification, and reveal-path contracts.
7. Ensure `prepare_preview` bypasses user profile discovery and continues using
   only the private preview definition.

### Error cases

- Reject unknown/unavailable profiles, unsupported cadence values, settings that
  changed after the save panel, and profile/extension mismatches as invalid
  input.
- Reject reuse of a consumed path authorization and use of authorization from a
  different media item.
- If the save panel is cancelled, return no destination and create no
  authorization record or export job.
- If capabilities cannot be inspected for the media asset, return a stable
  command error rather than an empty catalog that looks valid.
- Continue rejecting a second active export for the same media item.

### Tests and validation

- Add command/model tests for catalog serialization and stable profile data.
- Add pure filename/filter tests for all five profiles and both cadence suffixes,
  including Unicode names and existing extensions.
- Extend path tests for valid and invalid MP4/MOV combinations, uppercase
  extensions, source-path equality, directories, and temporary extensions.
- Extend registry tests for exact-settings consumption, cadence/profile
  mismatch, replay, media isolation, and concurrent single-consumer behavior.
- Add command tests proving path cancellation does not authorize or start an
  export and profile incompatibility is surfaced before progress begins.
- Run `cargo test --manifest-path src-tauri/Cargo.toml`.

### Exit gate

The frontend can discover the native catalog and perform a complete export with
one settings object, while a save-panel grant cannot be reused or changed to a
different profile/cadence request.

## Phase 4: Build the Frontend Export Controller and Client Contract

### Files and modules

- `src/domain/types.ts`
- `src/media/client.ts`
- `src/hooks/useExport.ts`
- `src/hooks/useExport.test.ts`
- `src/media/notifications.test.ts` if filename coverage is extension-specific
- frontend test clients and fixtures that implement `MediaClient`

### Work

1. Mirror the native catalog, profile, cadence, settings, and playback-intent
   response types in TypeScript. Treat profile IDs as opaque strings.
2. Extend `MediaClient` and the Tauri implementation with:
   - `listExportProfiles(mediaId)`;
   - settings-aware `chooseExportPath(mediaId, settings)`;
   - settings-aware `startExport(..., destination, settings)`.
3. Update the demo client to return the same logical profile catalog, derive an
   MP4 or MOV demonstration destination from the chosen profile, and retain the
   existing simulated progress/cancellation lifecycle.
4. Evolve `useExport` into a modal controller with explicit phases:
   `closed`, `configure`, `choosing-destination`, `exporting`, and terminal
   `completed`/`failed`/`cancelled` states.
5. On toolbar activation, load capabilities and enter configuration without
   opening the native save panel. Select the catalog recommendation on first
   use, then retain the last valid in-session profile/cadence selection while
   the media remains open.
6. Snapshot clips, annotation settings, and selected export settings when the
   user submits `Export...`. Pass the identical settings object to path choice
   and export start. Block later editor state changes from altering that job.
7. If destination selection is cancelled, return to configuration with the
   prior choices intact. Do not transition through a terminal cancelled export
   state because no native job began.
8. Preserve existing export event filtering by export ID, monotonic progress,
   ETA behavior, cancellation, notifications, listener cleanup, reveal, and
   failure reporting.
9. Add `Export another` to reset job-specific output/error/progress state and
   return to configuration while retaining the timeline snapshot and previous
   settings. A subsequent job must receive a new export ID and ignore all stale
   events from the prior job.
10. Define capability-load failure behavior as an in-modal error with retry and
    dismiss actions; do not invent frontend fallback profiles.

### Error cases

- Reject malformed catalogs in the controller: no profiles, duplicate IDs,
  missing recommendation, or a recommendation with an unsupported cadence.
- If a retained in-session profile is absent from a refreshed catalog, fall
  back to the native recommendation and keep the user in configuration.
- Ignore late save-panel or start results after modal dismissal/media change by
  using the same request identity discipline as progress events.
- Do not allow cancellation before a native export ID exists, and do not allow
  a second submit while choosing a destination or exporting.
- Keep failed/cancelled jobs available for dismissal and a clean retry path
  without leaking listeners.

### Tests and validation

- Update `useExport.test.ts` to cover every phase transition.
- Assert toolbar/open behavior loads profiles but does not choose a path.
- Assert recommended-default selection, user selection, retained settings,
  catalog refresh fallback, and malformed/load-failure behavior.
- Assert both path and start calls receive equal settings and a stable edit
  snapshot.
- Assert save-panel cancellation returns to configuration.
- Retain tests for progress, ETA, cancel, failure, success, reveal,
  notifications, cleanup, and stale export-event filtering.
- Add sequential export tests proving `Export another` retains settings while
  new events are isolated by export ID.
- Run `pnpm test -- --run` (or the repository's equivalent non-watch test
  command if the script already supplies `--run`).

### Exit gate

The frontend state machine completely models configuration through repeated
exports and has no remaining assumption that all outputs are MP4.

## Phase 5: Extend the Export Modal and Integrate It with the Editor

### Files and modules

- `src/components/ExportDialog.tsx`
- `src/components/ExportDialog.test.tsx` (new if behavior is not fully covered
  through app tests)
- `src/App.tsx`
- `src/App.test.tsx`
- `src/styles.css`
- `tests/e2e/editor.spec.ts`
- relevant E2E screenshot baselines/artifacts maintained by the repository

### Work

1. Extend the existing dialog rather than mounting a second export modal.
2. Add a compact configuration phase with:
   - a `Format` select populated from native profile capabilities and showing
     codec plus container in each label;
   - a two-option segmented `Frame rate` control for `Preserve` and `Max 60
     fps`;
   - a concise derived output row for extension and playback-intent availability;
   - `Cancel` and `Export...` commands.
3. Preserve the current progress and terminal UI, adding `Export another` next
   to the existing Reveal in Finder and Done actions after success.
4. Keep controls stable in size, use existing icon/button conventions, and add
   tooltips for any unfamiliar icon-only control. Do not add backend selection
   while only AVFoundation exists.
5. Reuse and verify focus trapping. Put initial focus on `Format`, restore focus
   to the invoking toolbar action on close, and keep keyboard navigation within
   the modal.
6. Allow Escape to close configuration and terminal phases. During exporting,
   require the explicit Cancel control so Escape cannot silently abort or hide
   a running job. Keep the dialog present but non-submittable while the native
   save panel is open.
7. Disable editor mutations, conflicting dialogs, toolbar export, and editor
   keyboard shortcuts in every non-closed export-modal phase. Keep the edit
   snapshot stable through destination selection and export.
8. Make the dialog fit the application's 900x620 minimum viewport, with a
   bounded responsive width and internal scrolling if vertical content exceeds
   the available space. Ensure labels and selected long profile names wrap or
   truncate without overlapping controls.
9. Keep loading, empty, capability-error, choosing-destination, exporting,
   completed, failed, and cancelled states visually distinct and accessible.

### Error cases

- Disable `Export...` until a valid profile and supported cadence are selected.
- Display capability errors and export errors inside the same modal without
  discarding the previous selection.
- Prevent double clicks from opening multiple save panels or starting multiple
  exports.
- Ensure a media close/change while the modal is open dismisses or resets the
  controller without submitting stale media IDs.

### Tests and validation

- Add component tests for profile rendering, cadence selection, derived output
  state, disabled/submitting states, focus trap, Escape behavior, and all action
  callbacks.
- Update `App.test.tsx` to prove Export opens configuration, freezes conflicting
  editor actions, passes the current edit snapshot, and restores normal editing
  after dismissal/completion.
- Update the demo E2E export flow to select at least one MOV and one MP4 variant,
  submit the save step, observe progress, complete, and use `Export another`.
- Add E2E coverage for save-panel cancellation via the demo client and for a
  failed export returning usable terminal controls.
- Refresh export dialog screenshots for configuration, progress, completion,
  and the minimum viewport; inspect them for clipping, overlap, and focus-state
  regressions.
- Run `pnpm test`.
- Run `pnpm build`.
- Run `pnpm test:e2e`.

### Exit gate

The first screen reached from Export is a usable configuration modal, all
existing lifecycle UI still works, and users can complete successive comparison
exports without reopening or editing the timeline.

## Phase 6: Documentation, Packaging, and Product Verification

### Files and modules

- `README.md`
- any existing repository documentation that promises MP4-only output or macOS
  13 support
- `.tasks/06ux6-quicktime/implementation-log.md` during the later implementation
  stage, not during this planning stage

### Work

1. Update platform requirements to macOS 15 or newer.
2. Replace MP4-only/H.264-only output claims with the five selectable
   codec/container profiles and two cadence modes.
3. Explain concisely that H.264/MOV with `Max 60 fps` is the default, MOV carries
   full-rate playback intent, and MP4 preserve remains available for comparison.
4. Keep preview/cache documentation distinct from user export formats.
5. Record the final native/frontend test matrix and manual QuickTime results in
   the implementation log when this plan is implemented.

### Validation

- Run the complete automated suite:
  - `pnpm test`
  - `pnpm build`
  - `pnpm test:e2e`
  - `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  - `cargo test --manifest-path src-tauri/Cargo.toml`
- Build the packaged application with `pnpm tauri build` and inspect the bundle
  deployment metadata to confirm the macOS 15.0 minimum.
- In the packaged app, export the same high-motion 4x timeline through all ten
  profile/cadence combinations with the profile-specific suggested filenames.
- Open each result in QuickTime Player and record slow-motion controls, playback
  speed, duration, visible cadence, file size, and decode success. Confirm the
  recommended H.264/MOV max-60 output plays at full speed without the unwanted
  slow-motion control.
- Repeat representative manual exports with annotations and audio, a
  mixed-speed timeline, portrait media, H.264 input, HEVC input, and one
  realistic high-motion source.
- Verify Reveal in Finder, cancellation, destination overwrite protection, and
  `Export another` in the packaged app.

### Exit gate

Automated tests, package metadata, and manual QuickTime inspection all support
the documented behavior and recommended default.

## Out of Scope

- Implementing FFmpeg or any second export backend.
- A dynamic exporter plugin/trait system before a second backend establishes
  shared requirements.
- Batch or concurrent matrix exports, job queues, aggregate progress, or
  automatic filename-collision resolution across multiple jobs.
- Independent codec/container controls or arbitrary preset/file-type strings.
- ProRes 4444, passthrough, fixed-resolution, low/medium-quality, bitrate,
  quality, resolution, color-space, HDR, or audio-codec controls.
- A user-facing playback-intent metadata toggle or MOV-without-intent profile.
- Per-segment variable-frame-rate output or a custom reader/writer sampling
  pipeline to avoid repeated frames in mixed-speed capped exports.
- Persisting export preferences in project files or changing project schema.
- Changing preview proxies from their internal H.264/MP4 cache format.
- Treating the profile comparison as a controlled codec benchmark or promising
  equal bitrate, color handling, audio encoding, or hardware behavior.

## Completion Criteria

- Export opens a configuration modal before any native save panel.
- The modal exposes exactly the five tested AVFoundation profiles and both
  cadence modes, using the native catalog as its source of truth.
- The initial recommendation is H.264/MOV with `Max 60 fps`; valid in-session
  user choices survive `Export another`.
- H.264, HEVC, and ProRes 422 outputs have their declared containers and encoded
  media subtypes; ProRes uses LPCM and delivery profiles retain compressed audio.
- `Preserve` retains high-rate retimed samples. `Max 60 fps` applies a ceiling
  only when effective retimed cadence exceeds 60 fps or cannot be trusted, and
  does not upsample ordinary lower-rate output.
- Every MOV output contains UInt8 full-frame-rate playback intent `1`; MP4
  outputs omit it. The recommended output no longer shows QuickTime's unwanted
  slow-motion control during manual verification.
- Save-panel filters, suggested names, validation, temporary files, and cleanup
  all honor the selected `.mp4` or `.mov` profile.
- A destination authorization can be consumed only once and only with the exact
  media/settings combination for which it was granted.
- Preview proxies remain internal H.264/MP4 artifacts and never appear in the
  profile catalog.
- Existing annotation, transform, audio, progress, ETA, cancellation,
  notification, reveal, overwrite-safety, and cleanup behavior is preserved.
- The app and bundle declare macOS 15.0 as the minimum, documentation matches
  the shipped choices, all automated validation passes, and the packaged-app
  QuickTime comparison is recorded.
