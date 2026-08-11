use strict;
use warnings;

my $path = 'src-tauri/src/media/export/avfoundation.rs';
open my $input, '<', $path or die "open $path: $!";
local $/;
my $source = <$input>;
close $input;

sub replace_once {
    my ($label, $pattern, $replacement) = @_;
    my $count = ($source =~ s/$pattern/$replacement/s);
    die "replacement failed: $label\n" unless $count == 1;
}

replace_once('module imports', qr/use super::\{
    annotation,
    error::MediaError,
    model::\{AnnotationInput, ClipInput\},
    paths::temporary_destination,
    validate::\{MAX_AUDIO_SPEED, clip_output_duration_us\},
\};

#\[derive\(Clone, Copy, Debug, Eq, PartialEq\)\]
pub enum ExportOutcome \{
    Completed,
    Cancelled,
\}/, <<'RUST');
use super::super::{
    annotation,
    error::MediaError,
    model::{AnnotationInput, ClipInput, ExportCadence},
    paths::temporary_destination,
    validate::{MAX_AUDIO_SPEED, clip_output_duration_us},
};
use super::{AvFoundationPreset, ExportContainer, ExportOutcome, ExportProfileDefinition};
RUST

replace_once('mac signature', qr/pub fn export_media<F>\(
    source: &Path,
    clips: &\[ClipInput\],
    annotation_settings: Option<&AnnotationInput>,
    destination: &Path,/, <<'RUST');
pub fn export_media<F>(
    source: &Path,
    clips: &[ClipInput],
    annotation_settings: Option<&AnnotationInput>,
    profile: &ExportProfileDefinition,
    cadence: ExportCadence,
    destination: &Path,
RUST

replace_once('av imports', qr/use objc2_av_foundation::\{
        AVAssetExportPresetHighestQuality, AVAssetExportSession, AVAssetExportSessionStatus,
        AVAudioMixInputParameters, AVAudioTimePitchAlgorithmSpectral, AVFileTypeMPEG4,
        AVMediaTypeAudio, AVMediaTypeVideo, AVMutableAudioMix, AVMutableAudioMixInputParameters,
        AVMutableComposition, AVURLAsset,
    \};/, <<'RUST');
use objc2_av_foundation::{
        AVAssetExportPresetAppleProRes422LPCM, AVAssetExportPresetHEVCHighestQuality,
        AVAssetExportPresetHighestQuality, AVAssetExportSession, AVAssetExportSessionStatus,
        AVAudioMixInputParameters, AVAudioTimePitchAlgorithmSpectral, AVFileTypeMPEG4,
        AVFileTypeQuickTimeMovie, AVMediaTypeAudio, AVMediaTypeVideo, AVMetadataItem,
        AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent, AVMutableAudioMix,
        AVMutableAudioMixInputParameters, AVMutableComposition, AVMutableMetadataItem,
        AVMutableVideoComposition, AVURLAsset,
    };
RUST

replace_once('foundation imports', qr/use objc2_core_media::\{CMTime, CMTimeRange\};
    use objc2_foundation::\{NSArray, NSError, NSString, NSURL\};/, <<'RUST');
use objc2_core_media::{CMTime, CMTimeRange, kCMPersistentTrackID_Invalid};
    use objc2_foundation::{NSArray, AnyObject, NSError, NSNumber, NSString, NSURL};
RUST

replace_once('source frame duration', qr/(let video_source = unsafe \{ asset\.tracksWithMediaType\(video_type\) \}
            \.firstObject\(\)
            \.ok_or_else\(\|\| MediaError::InvalidInput\("the source video track is missing"\.into\(\)\)\)\?;)/, <<'RUST');
$1
        let source_frame_duration = unsafe { video_source.minFrameDuration() };
RUST

replace_once('session profile', qr/let session = unsafe \{
            AVAssetExportSession::exportSessionWithAsset_presetName\(
                &composition,
                AVAssetExportPresetHighestQuality,
            \)
        \}
        \.ok_or_else\(\|\| \{
            MediaError::Native\("the highest-quality export preset is incompatible"\.into\(\)\)
        \}\)\?;
        let file_type = unsafe \{ AVFileTypeMPEG4 \}
            \.ok_or_else\(\|\| MediaError::Native\("MPEG-4 export is unavailable"\.into\(\)\)\)\?;
        if !unsafe \{ session\.supportedFileTypes\(\) \}\.containsObject\(file_type\) \{
            return Err\(MediaError::Native\(
                "this composition cannot be exported as MPEG-4"\.into\(\),
            \)\);
        \}/, <<'RUST');
let preset = unsafe {
            match profile.preset {
                AvFoundationPreset::H264 => AVAssetExportPresetHighestQuality,
                AvFoundationPreset::Hevc => AVAssetExportPresetHEVCHighestQuality,
                AvFoundationPreset::ProRes422 => AVAssetExportPresetAppleProRes422LPCM,
            }
        };
        let session = unsafe {
            AVAssetExportSession::exportSessionWithAsset_presetName(&composition, preset)
        }
        .ok_or_else(|| {
            MediaError::Native(format!(
                "the {} export preset is incompatible with this composition",
                profile.label
            ))
        })?;
        let file_type = unsafe {
            match profile.container {
                ExportContainer::Mp4 => AVFileTypeMPEG4,
                ExportContainer::Mov => AVFileTypeQuickTimeMovie,
            }
        }
        .ok_or_else(|| {
            MediaError::Native(format!("{} export is unavailable", profile.container_label))
        })?;
        if !unsafe { session.supportedFileTypes() }.containsObject(file_type) {
            return Err(MediaError::Native(format!(
                "this composition cannot be exported as {}",
                profile.container_label
            )));
        }
RUST

replace_once('cadence and metadata', qr/(let annotation_video_composition = annotation_settings
            \.map\(\|settings\| \{
                annotation::build_video_composition\(&composition, settings, clips, output_cursor_us\)
            \}\)
            \.transpose\(\)\?;)/, <<'RUST');
$1
        let cap_frame_rate = cadence == ExportCadence::Max60
            && should_cap_frame_rate(source_frame_duration, clips);
        let plain_video_composition = if cap_frame_rate && annotation_video_composition.is_none() {
            Some(unsafe {
                AVMutableVideoComposition::videoCompositionWithPropertiesOfAsset(&composition)
            })
        } else {
            None
        };
        let export_video_composition = annotation_video_composition
            .as_ref()
            .map(|composition| &composition.video_composition)
            .or(plain_video_composition.as_ref());
        if cap_frame_rate {
            // One fast segment makes the 60 fps ceiling apply across this whole composition.
            if let Some(video_composition) = export_video_composition {
                unsafe {
                    video_composition
                        .setSourceTrackIDForFrameTiming(kCMPersistentTrackID_Invalid);
                    video_composition.setFrameDuration(CMTime::new(1, 60));
                }
            }
        }
        let playback_intent = if profile.container == ExportContainer::Mov {
            let identifier = unsafe {
                AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent
            }
            .ok_or_else(|| {
                MediaError::Native(
                    "QuickTime full-frame-rate playback intent is unavailable".into(),
                )
            })?;
            let item = unsafe { AVMutableMetadataItem::metadataItem() };
            let value: objc2::rc::Retained<AnyObject> = NSNumber::new_u8(1).into();
            unsafe {
                item.setIdentifier(Some(identifier));
                item.setDataType(Some(&NSString::from_str(
                    "com.apple.metadata.datatype.uint8",
                )));
                item.setValue(Some(&value));
            }
            Some((item, value))
        } else {
            None
        };
RUST

replace_once('session composition and metadata', qr/if let Some\(video_composition\) = &annotation_video_composition \{
                session\.setVideoComposition\(Some\(&video_composition\.video_composition\)\);
            \}/, <<'RUST');
if let Some(video_composition) = export_video_composition {
                session.setVideoComposition(Some(video_composition));
            }
            if let Some((item, _value)) = &playback_intent {
                let metadata_item: &AVMetadataItem = item;
                session.setMetadata(Some(&NSArray::from_slice(&[metadata_item])));
            }
RUST

replace_once('cap helper', qr/\n#\[cfg\(not\(target_os = "macos"\)\)\]
pub fn export_media<F>/, <<'RUST');

#[cfg(target_os = "macos")]
fn should_cap_frame_rate(
    source_frame_duration: objc2_core_media::CMTime,
    clips: &[ClipInput],
) -> bool {
    if !source_frame_duration
        .flags
        .contains(objc2_core_media::CMTimeFlags::Valid)
        || source_frame_duration
            .flags
            .intersects(objc2_core_media::CMTimeFlags::ImpliedValueFlagsMask)
        || source_frame_duration.value <= 0
        || source_frame_duration.timescale <= 0
    {
        return true;
    }
    let source_fps =
        source_frame_duration.timescale as f64 / source_frame_duration.value as f64;
    clips.iter().any(|clip| {
        !clip.speed.is_finite() || clip.speed <= 0.0 || source_fps * clip.speed > 60.001
    })
}

#[cfg(not(target_os = "macos"))]
pub fn export_media<F>
RUST

replace_once('nonmac signature', qr/pub fn export_media<F>
\(
    _source: &Path,
    _clips: &\[ClipInput\],
    _annotation_settings: Option<&AnnotationInput>,
    _destination: &Path,/, <<'RUST');
pub fn export_media<F>(
    _source: &Path,
    _clips: &[ClipInput],
    _annotation_settings: Option<&AnnotationInput>,
    _profile: &ExportProfileDefinition,
    _cadence: ExportCadence,
    _destination: &Path,
RUST

replace_once('mov cleanup', qr/name\.ends_with\("\.mp4"\)/, '(name.ends_with(".mp4") || name.ends_with(".mov"))');

open my $output, '>', $path or die "write $path: $!";
print {$output} $source;
close $output;
