# QuickTime Slow-Motion and Export Profiles Research

## Summary

QuickTime's slow-motion control is triggered by VideoEdit's accelerated sample
timing. `src-tauri/src/media/export.rs` retains every source frame and compresses
its timestamps with `scaleTimeRange_toDuration`, so the checked-in 30 fps fixture
becomes 120 fps at 4x. Apple provides a macOS 15 full-frame-rate playback-intent
metadata item for this case, but local probes found that AVFoundation retains it
in QuickTime MOV and silently omits it from MP4
([full-frame-rate playback intent](https://developer.apple.com/documentation/avfoundation/avmetadataidentifier/quicktimemetadatafullframerateplaybackintent)).

The requested product direction is now broader than choosing one fix: Export
should open an in-app modal where the user can select an output profile and
choose whether to preserve retimed frame timing or cap it at 60 fps. This makes
the competing QuickTime strategies directly testable and creates a stable place
for additional export backends later.

MP4 and MOV are containers, not codecs. The UI should therefore offer tested
codec/container profiles instead of independent controls that can form invalid
combinations. The recommended initial AVFoundation profiles are:

- H.264 / MP4
- H.264 / QuickTime MOV
- HEVC / MP4
- HEVC / QuickTime MOV
- Apple ProRes 422 / QuickTime MOV

Each profile supports `Preserve` and `Max 60 fps` cadence modes. MOV profiles
automatically write full-frame-rate playback intent `1`; MP4 profiles cannot
carry that item through the tested AVFoundation paths. The recommended default
is H.264 / MOV with `Max 60 fps`, while all alternatives remain available for
side-by-side export.

The current progress/result modal should gain a configuration phase rather than
adding a separate overlapping dialog. After a successful export, an `Export
another` action should return to the configuration phase with the prior choices
retained. Sequential exports fit the existing single-export registry and are
enough for comparison; batch or concurrent matrix export is not required.

## Current Behavior

### Native export has one hard-coded profile

- `src-tauri/src/media/export.rs` builds one `AVMutableComposition`, retimes its
  video and audio ranges, optionally attaches an annotation video composition,
  and creates `AVAssetExportSession` with
  `AVAssetExportPresetHighestQuality`.
- The session always uses `AVFileTypeMPEG4`. The checked-in fixture probe showed
  this preset produces H.264 (`avc1`) for both H.264 and HEVC inputs.
- No export settings cross the frontend/native boundary. `start_export` accepts
  media, clips, annotations, and destination only.
- `src-tauri/src/media/paths.rs` accepts only `.mp4` destinations and hard-codes
  `.mp4` temporary files.
- Preview proxies reuse `export_media` and are intentionally cached as MP4 for
  WebKit compatibility.

### The existing modal begins after destination selection

- The toolbar Export command calls `useExport.start` immediately.
- `useExport.start` opens the native save panel through `chooseExportPath`, then
  starts the native job.
- `src/components/ExportDialog.tsx` is hidden while status is `idle` and appears
  only for exporting, completed, failed, or cancelled states.
- The modal already owns progress, time remaining, cancellation, failure,
  completion, and Reveal in Finder. It is the correct surface to extend with
  profile configuration.
- The native registry permits one active export per media item and separately
  authorizes paths returned by the save panel.

### Retiming creates the QuickTime behavior

- Each retained source range is inserted with all samples intact.
- `scaleTimeRange_toDuration` compresses presentation timestamps by clip speed;
  it does not select a delivery-rate subset of frames.
- The generated source fixture is 30 fps. It exports at 120 fps at 4x, and the
  supported 128x speed has a theoretical retimed cadence of 3,840 fps when the
  output remains long enough to contain multiple frames.
- Annotation exports attach a default `AVMutableVideoComposition`, but a probe
  confirmed that its source-derived timing still produces 120 fps at 4x. Plain
  exports have no video composition.

The issue is produced by VideoEdit's own timing, not copied slow-motion metadata.

## Terminology and Configuration Axes

### Format profile

A format profile is a valid, backend-owned combination of:

- backend identifier
- video codec
- container and file extension
- audio encoding implied by the backend preset
- playback-intent capability
- supported cadence modes

The frontend should treat the profile ID as opaque. It may display descriptive
fields returned by the backend, but it must not reconstruct a preset or infer
container compatibility from the label.

### Cadence mode

Cadence is independent of codec/container profile:

- `Preserve`: retain every retimed source sample and its resulting high frame
  rate.
- `Max 60 fps`: preserve native timing when the retimed stream is already 60 fps
  or lower; otherwise sample through a 60 fps video composition.

`Max 60 fps` is a ceiling, not a request to upsample every output to exactly 60.
Forcing a normal 30 fps movie to 60 duplicates samples and can increase size.

### Playback intent

Playback intent is derived from container capability, not a third user-facing
toggle in the initial modal:

- MOV: write UInt8 `1`, meaning full-frame-rate playback.
- MP4: omit it because AVFoundation did not serialize the item in any tested
  MP4 writing path.

This gives the desired comparison without exposing a platform metadata key as a
low-level option. `Preserve` MOV tests metadata-based playback; `Preserve` MP4
tests current high-frame-rate behavior; either `Max 60 fps` profile tests frame
sampling.

## AVFoundation Capability Findings

### Tested codec/container matrix

A disposable AVFoundation probe retimed the repository's four-second fixture to
one second, created export sessions with the available highest-quality presets,
enumerated `supportedFileTypes`, exported each supported MP4/MOV combination,
and inspected the encoded media subtype:

| AVFoundation preset | MP4 | MOV | Observed video codec | Uncapped rate |
| --- | --- | --- | --- | ---: |
| `HighestQuality` | supported | supported | H.264 (`avc1`) | 120 fps |
| `HEVCHighestQuality` | supported | supported | HEVC (`hvc1`) | 120 fps |
| `AppleProRes422LPCM` | unsupported | supported | ProRes 422 (`apcn`) | 120 fps |
| `AppleProRes4444LPCM` | unsupported | supported | ProRes 4444 (`ap4h`) | 120 fps |
| `Passthrough` | supported | supported | source codec | 120 fps |

The H.264 preset was also tested with an HEVC source and produced H.264, so it
can represent an H.264 profile rather than merely inheriting the source codec.
The ProRes preset names explicitly pair ProRes video with linear PCM audio;
H.264/HEVC highest-quality exports use the current compressed delivery behavior.

Actual availability remains asset/runtime dependent. The backend must check
preset compatibility and `supportedFileTypes` instead of assuming every profile
works for every future input.

### Cap and metadata matrix

The same 4x composition was exported with a 1/60 video composition and metadata
intent `1`:

| Profile | Encoded rate | Playback intent |
| --- | ---: | --- |
| H.264 / MP4 | 60 fps | absent |
| H.264 / MOV | 60 fps | `1` |
| HEVC / MP4 | 60 fps | absent |
| HEVC / MOV | 60 fps | `1` |
| ProRes 422 / MOV | 60 fps | `1` |
| Passthrough / MOV | 120 fps | `1` |

H.264, HEVC, and ProRes 422 all honor the same cap implementation. Playback
intent is a MOV-container behavior and survived across every tested MOV codec.
Passthrough ignored the video composition and remained 120 fps, so it cannot
promise cap or annotation semantics and should not be exposed initially.

### Metadata serialization

`AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent` begins at
macOS 15. MOV retained it in a movie-level `meta`/`mdta` atom under
`com.apple.quicktime.full-frame-rate-playback-intent`, and AVFoundation read the
UInt8 value back as `1`.

MP4 omitted it when supplied as identifier/value metadata, with an explicit
UInt8 data type, through key/key-space form, through `AVMutableMovie`, and
through an `AVAssetReader`/`AVAssetWriter` remux. The MP4 limitation is not a
missing Rust binding.

The checked-in `objc2-av-foundation 0.3.2` bindings already expose the MOV file
type, HEVC and ProRes presets, mutable metadata item, and playback-intent
identifier. `src-tauri/Cargo.toml` needs the relevant metadata feature flags.

### Sampling and indicative sizes

A cadence probe counted encoded video samples and bytes for H.264 MOV:

| Speed and timing | Nominal rate | Samples | Bytes |
| --- | ---: | ---: | ---: |
| 1x, native timing | 30 fps | 124 | 6,018 |
| 1x, forced 60 fps | 59.75 fps | 243 | 10,847 |
| 1.5x, native timing | 45.01 fps | 124 | 6,630 |
| 1.5x, forced 60 fps | 60 fps | 164 | 7,663 |
| 4x, native timing | 120 fps | 124 | 5,994 |
| 4x, capped at 60 fps | 60 fps | 64 | 3,538 |
| 4x, capped at 30 fps | 30 fps | 34 | 2,330 |

For the uncapped color-bar fixture, container/codec outputs were approximately
5.8-6.0 KB for H.264, 9.0-9.1 KB for HEVC, 118 KB for ProRes 422, and 167 KB for
ProRes 4444. The fixture is tiny, synthetic, and highly compressible; these
ratios are not representative codec benchmarks. They show why the UI should
support actual side-by-side exports rather than make universal size claims.

## Recommended Export Profiles

### Initial catalog

The native backend should return these stable profiles:

| Profile ID | UI label | Preset | File type | Audio | Intent |
| --- | --- | --- | --- | --- | --- |
| `avfoundation.h264-mp4` | H.264 - MP4 | `HighestQuality` | MPEG-4 `.mp4` | AAC | unavailable |
| `avfoundation.h264-mov` | H.264 - QuickTime | `HighestQuality` | MOV `.mov` | AAC | full rate |
| `avfoundation.hevc-mp4` | HEVC - MP4 | `HEVCHighestQuality` | MPEG-4 `.mp4` | AAC | unavailable |
| `avfoundation.hevc-mov` | HEVC - QuickTime | `HEVCHighestQuality` | MOV `.mov` | AAC | full rate |
| `avfoundation.prores422-mov` | Apple ProRes 422 - QuickTime | `AppleProRes422LPCM` | MOV `.mov` | LPCM | full rate |

The display label can be refined during implementation, but codec and container
must both remain visible. The modal's field label should be `Format`, not
`Codec`, because the selection controls the whole profile.

All five profiles advertise `Preserve` and `Max 60 fps`. The default is
`avfoundation.h264-mov` plus `max-60`, reflecting the earlier accepted macOS 15,
MOV, full-rate intent, and file-size direction without removing test variants.

### Deliberately excluded initial profiles

- ProRes 4444 is available, but VideoEdit currently produces opaque video and
  does not model alpha. It adds substantial output size without a current
  product requirement.
- Passthrough ignored the cap video composition in the probe and would also
  bypass rendered annotations. It needs its own compatibility rules and cannot
  participate in the common profile contract.
- Fixed-resolution presets conflate codec comparison with scaling. Keep source
  dimensions for the first profile set so tests isolate codec, container, and
  cadence.
- Low/medium-quality H.264 presets add another bitrate/size axis before the
  first comparison surface has been evaluated.

The profile catalog can add these later without changing the request schema.

## Export Modal Design

### One modal with multiple phases

Extend the existing `ExportDialog` into this state machine:

1. `closed`: no export modal.
2. `configure`: choose format profile and frame-rate mode.
3. `choosing-destination`: native save panel is open; keep submitted options
   stable.
4. `exporting`: current progress, ETA, and Cancel controls.
5. `completed`, `failed`, or `cancelled`: current terminal result controls.

The toolbar Export command should open `configure`; it should no longer open the
save panel immediately. The modal blocks editor changes while open, so the clip
and annotation snapshot cannot drift while a destination is being chosen.

### Configuration controls

- `Format`: a select/menu populated from native profile capabilities.
- `Frame rate`: a segmented control with `Preserve` and `Max 60 fps`.
- A compact output-state row may show the derived extension and QuickTime intent
  status so the comparison is explicit without instructional copy.
- `Cancel`: close the modal without native work.
- `Export...`: snapshot clips/annotations/settings and open the native save
  panel using the profile's extension and filter.

The existing dialog style, focus trap, Escape handling, responsive width, and
button conventions should be reused. The modal must remain usable at the app's
small viewport and should scroll internally if content exceeds viewport height.

### Destination and repeated comparisons

The native save panel remains necessary for a user-authorized destination. Its
filter and suggested extension come from the selected profile. Suggested names
should include a stable profile/cadence suffix, for example:

- `source-edited-h264-preserve.mp4`
- `source-edited-h264-60fps.mov`
- `source-edited-hevc-60fps.mp4`
- `source-edited-prores422-preserve.mov`

If the save panel is cancelled, return to `configure` with the choices intact.
After completion, retain Reveal in Finder and Done, and add `Export another`.
That action returns to `configure` with the previous choices and timeline
snapshot so the user can change one axis and produce a neighboring file.

Do not add batch export in this task. Sequential comparison avoids new queue,
aggregate-progress, cancellation, filename-collision, and resource-contention
semantics while satisfying the requested workflow.

## Frontend and Native Contract

### Capability response

Add a native command such as `list_export_profiles(media_id)` returning a
serializable catalog. A profile needs at least:

```text
id
backendId
label
extension
containerLabel
videoCodecLabel
audioCodecLabel
supportedCadenceModes
playbackIntent
```

The response should identify a recommended default but the frontend should keep
the user's last in-session selection while the media remains open. Export
settings do not belong in project files because they do not alter the edit.

Capability discovery should filter profiles using the current platform and
source asset where practical. Final compatibility must still be validated
against the built composition because annotations, transforms, and future
backend constraints may affect support.

### Export request

Define a shared request model with stable string/enum values:

```text
ExportSettings {
  profileId
  cadence: preserve | max-60
}
```

Pass the same settings to both `choose_export_path` and `start_export`. Native
code owns validation; unknown profile IDs, unsupported cadence modes, and
extension mismatches are invalid input.

Bind the path authorization to the exact settings, not only the path. The
current `HashSet<PathBuf>` allows any export configuration to consume a path
chosen for another configuration. Store an authorization record containing the
normalized path and settings, then consume it atomically in `start_export`.

### Backend boundary

Keep profile IDs backend-qualified from the start. The recommended native module
shape is:

```text
media/export/mod.rs
  shared settings, profile catalog, dispatch, lifecycle helpers
media/export/avfoundation.rs
  current composition and AVAssetExportSession implementation
```

Dispatch through an exhaustive backend enum/match initially. Do not add a
dynamic trait/plugin loader while only AVFoundation exists. A future FFmpeg or
other backend can add profiles and one dispatch branch while reusing frontend
configuration, path authorization, progress events, cancellation, notifications,
and result UI.

Backend profiles must promise observable output properties, not internal flags.
For example, `avfoundation.hevc-mov` promises HEVC in MOV and must verify preset
and file-type compatibility before starting. A future backend may offer a
semantically similar profile under its own ID without pretending its quality,
bitrate, color, or metadata behavior is byte-equivalent.

## AVFoundation Implementation Details

### Map profiles to presets and file types

Resolve profile ID to a closed native definition containing preset, file type,
extension, metadata policy, and supported cadence modes. Create the export
session from that preset and reject the profile if:

- the preset is incompatible with the constructed composition,
- the requested file type is absent from `supportedFileTypes`, or
- the playback-intent identifier required by a MOV profile is unavailable.

Do not accept a preset name, file type UTI, or codec string supplied directly by
the frontend.

### Implement the cadence choice once

For `Preserve`, leave frame timing source-derived. Reuse the annotation video
composition when annotations exist; otherwise do not create a plain one.

For `Max 60 fps`:

1. Read the source video's valid positive `minFrameDuration`.
2. Divide it by each clip speed to find the shortest retimed interval.
3. If all retained timing is 60 fps or lower, preserve existing timing.
4. If any interval exceeds 60 fps, or source timing is invalid/indefinite,
   reuse the annotation composition or create a plain composition.
5. Set `sourceTrackIDForFrameTiming` to
   `kCMPersistentTrackID_Invalid` and `frameDuration` to 1/60.

The cap logic belongs in the AVFoundation backend and is shared across its
profiles. It must not be duplicated in annotation code or frontend estimates.

### Apply intent to MOV profiles

Attach one `AVMutableMetadataItem` with identifier
`AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent` and UInt8
value `1` to every MOV profile. It is semantically correct for both cadence
modes and preserves a clear full-speed contract if frame policies change later.

MP4 profiles omit the item. The UI/catalog may report intent as unavailable so
users understand that preserve-mode MP4 is expected to reproduce the original
QuickTime behavior at 120 fps and above.

### Preserve preview behavior

Preview proxies are not user profiles. Keep an internal AVFoundation H.264/MP4
preview definition and the established cache key/asset-protocol behavior. The
preview can use `Max 60 fps` internally for storage efficiency, but it must not
appear in the export profile list.

Make `temporary_destination` preserve the validated destination extension and
make abandoned-export cleanup recognize `.mp4` and `.mov`. Preview pruning can
remain MP4-specific.

### Keep macOS 15 as the deployment floor

The user accepted macOS 15, and MOV preserve profiles depend on the playback
intent added there. Update both:

- `.cargo/config.toml`: `MACOSX_DEPLOYMENT_TARGET = "15.0"`
- `src-tauri/tauri.conf.json`: `minimumSystemVersion = "15.0"`

Update README platform/output documentation to describe selectable MP4/MOV and
codec profiles rather than one universal H.264/AAC MP4 output.

## Tradeoffs and Constraints

### Comparison profiles are not controlled codec benchmarks

AVAssetExportSession presets choose more than a codec. They can differ in
bitrate, encoder behavior, audio format, color handling, and hardware use.
ProRes 422 includes LPCM audio while H.264/HEVC profiles use compressed delivery
audio. Side-by-side results are valid product experiments, but file-size or
quality differences cannot be attributed only to the named video codec.

### Preserve mode deliberately allows the original issue

High-rate MP4 preserve exports cannot carry the tested playback-intent item and
may show QuickTime's slow-motion UI. That is now an intentional comparison
profile, not the recommended default. MOV preserve profiles retain full-rate
intent and are the metadata-based alternative.

### Sampling loses temporal information

At 4x, a 30 fps source has 120 distinct source samples per output second. A
60 fps cap drops half. Fast motion may be less smooth, brief source events may
disappear, and later slow-motion editing cannot recover discarded frames.

Rates that do not divide evenly into 60 require a repeating uneven selection
pattern and can exhibit temporal judder. This changes visual cadence, not output
duration or edited speed.

### The cap is export-wide for mixed-speed timelines

`AVMutableVideoComposition` has one `frameDuration`. If one segment requires the
cap, slower segments in the same movie are also rendered on the 60 fps cadence
and may contain repeated frames. This can partly offset size savings. Avoiding
that behavior requires a custom variable-frame-rate reader/writer pipeline or
materialized segments and is not justified for the initial backend.

### More profiles expand verification and support surface

Five profiles and two cadence modes create ten output combinations before
annotation, audio, transform, and source-codec variations. Runtime capability
checks, table-driven tests, and clear profile IDs are required to keep this
manageable. Adding every AVFoundation preset now would create option overload
without improving the current experiment.

### Additional backends require semantic capability mapping

A second backend will have different codec availability, metadata support,
progress/cancellation behavior, and licensing/distribution constraints. The
profile contract must allow backend-specific options rather than assuming every
backend implements an identical H.264 or HEVC preset. Backend IDs should remain
hidden in the UI while only one exists and become a menu/grouping only when a
real choice is available.

## Alternatives Considered

### Independent container and codec menus

This directly exposes both axes but permits unsupported states such as ProRes in
MP4 and forces dependent disabling. A combined format profile is more accurate,
easier to validate, and still makes both properties visible in its label.

### One fixed MOV/capped output

This remains the safest default for the QuickTime bug, but it prevents the user
from comparing metadata preservation, frame sampling, H.264, HEVC, and ProRes.
It no longer matches the requested exploratory workflow.

### Expose playback intent as a checkbox

That would allow MOV-without-intent experiments, but it exposes an obscure
container detail and creates knowingly ambiguous outputs. Automatic intent on
MOV plus MP4/MOV preserve comparison covers the product question with fewer
states. It can become an advanced profile later if isolation of metadata alone
is required.

### Batch-export a selected matrix

Batch output would make comparison faster, but introduces queue and filename
semantics, aggregate progress, per-job failure/cancellation, and much greater
CPU/storage pressure. `Export another` provides a controlled sequential loop
using the existing lifecycle.

### Add a generic exporter trait immediately

A trait without a second implementation would force progress closures,
cancellation, platform availability, and profile discovery into an abstraction
before their true common shape is known. Backend-qualified profile IDs and a
static dispatch module establish the boundary without speculative indirection.

## Testing Strategy

### Frontend behavior

- Export toolbar action opens the configuration phase and does not open the
  native save panel immediately.
- The profile menu renders native capabilities and selects the recommended
  default on first use.
- Both cadence modes are selectable; the last in-session selection survives
  terminal state and `Export another`.
- Submitted settings are snapshotted and passed unchanged to path selection and
  export start.
- Cancelling the native save panel returns to configuration rather than closing
  the modal or starting a job.
- Progress, ETA, cancellation, failure, completion, notifications, Reveal in
  Finder, Done, and listener cleanup continue to work.
- `Export another` returns to configuration without allowing a stale progress
  event to attach to the next job.
- Focus trapping, Escape, disabled toolbar state, and compact viewport layout
  work in every modal phase.

### Native contract

- Profile catalog serialization has stable unique IDs, valid backend IDs,
  extensions, cadence capabilities, and one supported default.
- Unknown profile/backend IDs, unsupported cadence values, and mismatched path
  extensions are rejected.
- Path authorization is bound to and consumed with the exact settings.
- Save-panel suggestions and filters match `.mp4` and `.mov` profiles.
- Temporary paths and abandoned cleanup preserve and recognize both extensions.
- Preview proxies remain internal MP4 artifacts and are absent from the user
  catalog.

### AVFoundation integration matrix

Using the small checked-in fixtures, assert for every initial profile:

- output container/extension is correct,
- video media subtype is `avc1`, `hvc1`, or `apcn` as declared,
- audio subtype is AAC or LPCM as declared when source audio is retained,
- preserve-mode 4x output remains near 120 fps,
- max-60 4x output is no greater than 60 fps,
- MOV contains playback intent UInt8 `1`,
- MP4 omits playback intent,
- duration, dimensions, transforms, and cancellation remain correct.

Repeat annotation rendering for at least each preset family (H.264, HEVC,
ProRes) and both cadence paths. Retain the existing audio-speed, audio-cutoff,
maximum-speed silence, mixed-audio alignment, destination preservation,
temporary cleanup, portrait, and burned-in-pixel assertions.

### Product comparison

- Package the app with macOS 15 deployment metadata.
- Export the same high-motion 4x timeline through all initial profiles in both
  cadence modes using the profile-specific suggested names.
- Open all outputs in QuickTime Player and compare slow-motion UI, playback
  speed, cadence, duration, image quality, file size, and decode behavior.
- Repeat with annotations, audio, mixed speeds, portrait transform, H.264 input,
  HEVC input, and one realistic high-motion source.
- Record empirical results before changing the recommended default or adding
  more profiles; the color-bar probe is not a quality benchmark.

## Design Decisions

### Decisions made

#### Make export a configurable modal workflow

Rationale: the user wants to compare output strategies side by side, and the app
already has a modal for progress and terminal state.

Implementation consequence: extend `ExportDialog` and `useExport` with
configuration and destination-selection phases; the toolbar opens configuration
instead of the save panel.

#### Model valid codec/container profiles

Rationale: MP4 and MOV are containers, while H.264, HEVC, and ProRes are codecs.
A profile prevents unsupported combinations and gives each backend ownership of
its actual output contract.

Implementation consequence: the native capability catalog returns opaque,
backend-qualified profile IDs and descriptive output properties.

#### Start with five AVFoundation profiles

Rationale: local probes verified H.264 and HEVC in MP4/MOV and ProRes 422 in MOV.
This is enough variety to compare delivery, QuickTime metadata, compression, and
mezzanine output without exposing every preset.

Implementation consequence: ship H.264/MP4, H.264/MOV, HEVC/MP4, HEVC/MOV, and
ProRes 422/MOV. Exclude ProRes 4444, passthrough, fixed-resolution, and low
quality presets initially.

#### Expose Preserve and Max 60 fps cadence modes

Rationale: these are the two meaningful strategies under investigation:
preserve every retimed sample or limit delivery cadence and file growth.

Implementation consequence: pass cadence in `ExportSettings`; apply the 60 fps
video composition only when max-60 timing would otherwise be exceeded.

#### Derive playback intent from MOV profiles

Rationale: full-rate intent `1` is semantically correct for VideoEdit output and
survived across all tested MOV codecs, while AVFoundation omitted it from MP4.

Implementation consequence: every MOV profile writes intent `1`; MP4 profiles
report it unavailable and omit it. Do not add an initial metadata checkbox.

#### Default to H.264 MOV with Max 60 fps

Rationale: it combines the accepted macOS 15/MOV direction, explicit full-rate
intent, conventional delivery cadence, and broad H.264 decoding while leaving
all comparison options accessible.

Implementation consequence: native capabilities mark
`avfoundation.h264-mov` plus `max-60` as recommended; frontend honors that only
until the user has an in-session selection.

#### Support sequential comparison with Export another

Rationale: repeated one-at-a-time exports satisfy side-by-side testing without
adding queue, concurrency, or aggregate progress behavior.

Implementation consequence: completion includes `Export another`, retains prior
settings, and suggests profile/cadence-specific filenames.

#### Establish a backend boundary without a plugin abstraction

Rationale: future exporters need stable UI and lifecycle contracts, but only
AVFoundation exists today.

Implementation consequence: qualify profiles by backend, use native capability
discovery and static dispatch, and separate shared export orchestration from the
AVFoundation implementation. Add a dynamic abstraction only when a second
backend proves its required shape.

#### Keep macOS 15 as the minimum

Rationale: the user accepts the platform floor, and MOV preserve profiles depend
on the full-frame-rate intent introduced in macOS 15.

Implementation consequence: raise both Cargo's deployment target and Tauri's
bundle minimum to 15.0 and update documentation.
