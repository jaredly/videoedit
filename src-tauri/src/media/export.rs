#![allow(deprecated)]

use std::{
    fs,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, SystemTime},
};

use super::{
    annotation,
    error::MediaError,
    model::{
        AnnotationInput, ClipInput, ExportCadence, ExportProfile, ExportProfileCatalog,
        ExportSettings,
    },
    paths::temporary_destination,
    validate::{MAX_AUDIO_SPEED, clip_output_duration_us},
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExportOutcome {
    Completed,
    Cancelled,
}

const PROFILE_H264_MP4: &str = "avfoundation.h264-mp4";
const PROFILE_H264_MOV: &str = "avfoundation.h264-mov";
const PROFILE_HEVC_MP4: &str = "avfoundation.hevc-mp4";
const PROFILE_HEVC_MOV: &str = "avfoundation.hevc-mov";
const PROFILE_PRORES422_MOV: &str = "avfoundation.prores422-mov";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum AvFoundationProfile {
    H264Mp4,
    H264Mov,
    HevcMp4,
    HevcMov,
    ProRes422Mov,
}

impl AvFoundationProfile {
    const PUBLIC: [Self; 5] = [
        Self::H264Mp4,
        Self::H264Mov,
        Self::HevcMp4,
        Self::HevcMov,
        Self::ProRes422Mov,
    ];

    fn id(self) -> &'static str {
        match self {
            Self::H264Mp4 => PROFILE_H264_MP4,
            Self::H264Mov => PROFILE_H264_MOV,
            Self::HevcMp4 => PROFILE_HEVC_MP4,
            Self::HevcMov => PROFILE_HEVC_MOV,
            Self::ProRes422Mov => PROFILE_PRORES422_MOV,
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::H264Mp4 | Self::HevcMp4 => "mp4",
            Self::H264Mov | Self::HevcMov | Self::ProRes422Mov => "mov",
        }
    }

    fn is_mov(self) -> bool {
        self.extension() == "mov"
    }

    fn capability(self) -> ExportProfile {
        let (label, container, video, audio) = match self {
            Self::H264Mp4 => ("H.264 - MP4", "MP4", "H.264", "AAC"),
            Self::H264Mov => ("H.264 - QuickTime", "QuickTime MOV", "H.264", "AAC"),
            Self::HevcMp4 => ("HEVC - MP4", "MP4", "HEVC", "AAC"),
            Self::HevcMov => ("HEVC - QuickTime", "QuickTime MOV", "HEVC", "AAC"),
            Self::ProRes422Mov => (
                "Apple ProRes 422 - QuickTime",
                "QuickTime MOV",
                "Apple ProRes 422",
                "Linear PCM",
            ),
        };
        ExportProfile {
            id: self.id().into(),
            backend_id: "avfoundation".into(),
            label: label.into(),
            extension: self.extension().into(),
            container_label: container.into(),
            video_label: video.into(),
            audio_label: audio.into(),
            supports_playback_intent: self.is_mov(),
            supported_cadences: vec![ExportCadence::Preserve, ExportCadence::Max60],
        }
    }
}

fn resolve_profile(settings: &ExportSettings) -> Result<AvFoundationProfile, MediaError> {
    let profile = AvFoundationProfile::PUBLIC
        .into_iter()
        .find(|profile| profile.id() == settings.profile_id)
        .ok_or_else(|| {
            MediaError::InvalidInput(format!(
                "unknown or unavailable export profile '{}'",
                settings.profile_id
            ))
        })?;
    let actual_extension = settings.profile_id.rsplit_once('-').map(|(_, value)| value);
    if actual_extension != Some(profile.extension()) {
        return Err(MediaError::InvalidInput(
            "invalid export profile definition".into(),
        ));
    }
    Ok(profile)
}

pub fn export_profile_catalog() -> ExportProfileCatalog {
    ExportProfileCatalog {
        profiles: AvFoundationProfile::PUBLIC
            .into_iter()
            .map(AvFoundationProfile::capability)
            .collect(),
        recommended_settings: ExportSettings {
            profile_id: PROFILE_H264_MOV.into(),
            cadence: ExportCadence::Max60,
        },
    }
}

pub fn profile_extension(settings: &ExportSettings) -> Result<&'static str, MediaError> {
    Ok(resolve_profile(settings)?.extension())
}

pub fn preview_settings() -> ExportSettings {
    ExportSettings {
        profile_id: PROFILE_H264_MP4.into(),
        cadence: ExportCadence::Max60,
    }
}

#[cfg(target_os = "macos")]
#[allow(clippy::too_many_arguments)]
pub fn export_media_with_settings<F>(
    source: &Path,
    clips: &[ClipInput],
    annotation_settings: Option<&AnnotationInput>,
    destination: &Path,
    settings: &ExportSettings,
    export_id: &str,
    cancel: Arc<AtomicBool>,
    mut on_progress: F,
) -> Result<ExportOutcome, MediaError>
where
    F: FnMut(f32),
{
    use block2::RcBlock;
    use objc2::rc::autoreleasepool;
    use objc2_av_foundation::{
        AVAssetExportPresetAppleProRes422LPCM, AVAssetExportPresetHEVCHighestQuality,
        AVAssetExportPresetHighestQuality, AVAssetExportSession, AVAssetExportSessionStatus,
        AVAudioMixInputParameters, AVAudioTimePitchAlgorithmSpectral, AVFileTypeMPEG4,
        AVFileTypeQuickTimeMovie, AVMediaTypeAudio, AVMediaTypeVideo,
        AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent, AVMetadataItem,
        AVMutableAudioMix, AVMutableAudioMixInputParameters, AVMutableComposition,
        AVMutableMetadataItem, AVMutableVideoComposition, AVURLAsset,
    };
    use objc2_core_foundation::{CGPoint, CGRect};
    use objc2_core_graphics::CGRectApplyAffineTransform;
    use objc2_core_media::{CMTime, CMTimeGetSeconds, CMTimeRange, kCMMetadataBaseDataType_UInt8};
    use objc2_foundation::{NSArray, NSError, NSNumber, NSString, NSURL};

    fn describe_error(error: &NSError) -> String {
        let reason = error
            .localizedFailureReason()
            .map(|value| format!(": {value}"))
            .unwrap_or_default();
        format!(
            "{} (domain {}, code {}){reason}",
            error.localizedDescription(),
            error.domain(),
            error.code()
        )
    }

    let profile = resolve_profile(settings)?;
    let destination_extension = destination.extension().and_then(|value| value.to_str());
    if !destination_extension.is_some_and(|value| value.eq_ignore_ascii_case(profile.extension())) {
        return Err(MediaError::InvalidInput(format!(
            "the selected profile requires a .{} destination",
            profile.extension()
        )));
    }
    let temp = temporary_destination(destination, export_id)?;
    let _ = fs::remove_file(&temp);
    let source_string = source
        .to_str()
        .ok_or_else(|| MediaError::InvalidInput("the source path is not valid UTF-8".into()))?
        .to_owned();
    let temp_string = temp
        .to_str()
        .ok_or_else(|| MediaError::InvalidInput("the export path is not valid UTF-8".into()))?
        .to_owned();

    let result = autoreleasepool(|_| {
        let source_url = NSURL::fileURLWithPath(&NSString::from_str(&source_string));
        let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&source_url, None) };
        let video_type = unsafe { AVMediaTypeVideo }
            .ok_or_else(|| MediaError::Native("video media type is unavailable".into()))?;
        let audio_type = unsafe { AVMediaTypeAudio }
            .ok_or_else(|| MediaError::Native("audio media type is unavailable".into()))?;
        let video_source = unsafe { asset.tracksWithMediaType(video_type) }
            .firstObject()
            .ok_or_else(|| MediaError::InvalidInput("the source video track is missing".into()))?;
        let audio_source = unsafe { asset.tracksWithMediaType(audio_type) }.firstObject();
        let composition = unsafe { AVMutableComposition::composition() };
        let video_target =
            unsafe { composition.addMutableTrackWithMediaType_preferredTrackID(video_type, 0) }
                .ok_or_else(|| {
                    MediaError::Native("could not create a video composition track".into())
                })?;
        let audio_target = if audio_source.is_some()
            && clips.iter().any(|clip| clip.speed <= MAX_AUDIO_SPEED)
        {
            Some(
                unsafe { composition.addMutableTrackWithMediaType_preferredTrackID(audio_type, 0) }
                    .ok_or_else(|| {
                        MediaError::Native("could not create an audio composition track".into())
                    })?,
            )
        } else {
            None
        };
        let preferred_transform = unsafe { video_source.preferredTransform() };
        let natural_size = unsafe { video_source.naturalSize() };
        let oriented_bounds = CGRectApplyAffineTransform(
            CGRect::new(CGPoint::ZERO, natural_size),
            preferred_transform,
        );
        let oriented_size = objc2_core_foundation::CGSize::new(
            oriented_bounds.size.width.abs(),
            oriented_bounds.size.height.abs(),
        );
        if !oriented_size.width.is_finite()
            || !oriented_size.height.is_finite()
            || oriented_size.width <= 0.0
            || oriented_size.height <= 0.0
        {
            return Err(MediaError::InvalidInput(
                "the source video transform produces invalid dimensions".into(),
            ));
        }
        unsafe {
            video_target.setPreferredTransform(preferred_transform);
            composition.setNaturalSize(oriented_size);
        }

        let (audio_mix, audio_parameters) = if let Some(audio_target) = &audio_target {
            let parameters = unsafe {
                AVMutableAudioMixInputParameters::audioMixInputParametersWithTrack(Some(
                    audio_target,
                ))
            };
            let mix = unsafe { AVMutableAudioMix::audioMix() };
            let parameters_ref: &AVAudioMixInputParameters = &parameters;
            unsafe { mix.setInputParameters(&NSArray::from_slice(&[parameters_ref])) };
            (Some(mix), Some(parameters))
        } else {
            (None, None)
        };
        struct InsertedClip {
            video_start_us: i64,
            source_start_us: i64,
            audio_start_us: i64,
            output_start_us: i64,
            source_duration_us: i64,
            output_duration_us: i64,
            audio_source_start_us: i64,
            audio_insert_duration_us: i64,
            retains_audio: bool,
        }

        let mut inserted_clips = Vec::with_capacity(clips.len());
        let mut video_cursor_us = 0_i64;
        let mut audio_cursor_us = 0_i64;
        let mut output_cursor_us = 0_i64;
        let mut previous_source_end_us = None;
        for clip in clips {
            let original_source_duration_us = clip.source_end_us - clip.source_start_us;
            let output_duration_us =
                clip_output_duration_us(original_source_duration_us, clip.speed)?;
            // Distinct compressed segments with different time mappings cannot share an exact
            // source boundary in AVFoundation. One microsecond is below frame/sample resolution.
            let separates_adjacent_segment = previous_source_end_us == Some(clip.source_start_us);
            let source_start_us = clip.source_start_us + i64::from(separates_adjacent_segment);
            let source_duration_us = clip.source_end_us - source_start_us;
            let retains_audio = audio_source.is_some() && clip.speed <= MAX_AUDIO_SPEED;
            let audio_insert_duration_us = if retains_audio {
                source_duration_us
            } else {
                output_duration_us
            };
            inserted_clips.push(InsertedClip {
                video_start_us: video_cursor_us,
                source_start_us,
                audio_start_us: audio_cursor_us,
                output_start_us: output_cursor_us,
                source_duration_us,
                output_duration_us,
                audio_source_start_us: source_start_us,
                audio_insert_duration_us,
                retains_audio,
            });
            video_cursor_us += source_duration_us;
            audio_cursor_us += audio_insert_duration_us;
            output_cursor_us += output_duration_us;
            previous_source_end_us = Some(clip.source_end_us);
        }

        for inserted_clip in &inserted_clips {
            let source_range = unsafe {
                CMTimeRange::new(
                    CMTime::new(inserted_clip.source_start_us, 1_000_000),
                    CMTime::new(inserted_clip.source_duration_us, 1_000_000),
                )
            };
            unsafe {
                video_target.insertTimeRange_ofTrack_atTime_error(
                    source_range,
                    &video_source,
                    CMTime::new(inserted_clip.video_start_us, 1_000_000),
                )
            }
            .map_err(|error| MediaError::Native(describe_error(&error)))?;
        }

        if let (Some(audio_source), Some(audio_target)) = (&audio_source, &audio_target) {
            for inserted_clip in &inserted_clips {
                let source_range = unsafe {
                    CMTimeRange::new(
                        CMTime::new(inserted_clip.audio_source_start_us, 1_000_000),
                        CMTime::new(inserted_clip.audio_insert_duration_us, 1_000_000),
                    )
                };
                unsafe {
                    audio_target.insertTimeRange_ofTrack_atTime_error(
                        source_range,
                        audio_source,
                        CMTime::new(inserted_clip.audio_start_us, 1_000_000),
                    )
                }
                .map_err(|error| MediaError::Native(describe_error(&error)))?;
            }
        }

        for inserted_clip in inserted_clips.iter().rev() {
            if inserted_clip.output_duration_us != inserted_clip.source_duration_us {
                let video_range = unsafe {
                    CMTimeRange::new(
                        CMTime::new(inserted_clip.video_start_us, 1_000_000),
                        CMTime::new(inserted_clip.source_duration_us, 1_000_000),
                    )
                };
                let scaled = unsafe { CMTime::new(inserted_clip.output_duration_us, 1_000_000) };
                unsafe {
                    video_target.scaleTimeRange_toDuration(video_range, scaled);
                    if inserted_clip.retains_audio {
                        if let Some(audio_target) = &audio_target {
                            let audio_range = CMTimeRange::new(
                                CMTime::new(inserted_clip.audio_start_us, 1_000_000),
                                CMTime::new(inserted_clip.source_duration_us, 1_000_000),
                            );
                            audio_target.scaleTimeRange_toDuration(audio_range, scaled);
                        }
                    }
                }
            }
        }
        if let Some(audio_parameters) = &audio_parameters {
            for inserted_clip in &inserted_clips {
                unsafe {
                    audio_parameters.setVolume_atTime(
                        if inserted_clip.retains_audio {
                            1.0
                        } else {
                            0.0
                        },
                        CMTime::new(inserted_clip.output_start_us, 1_000_000),
                    );
                }
            }
        }

        let preset = unsafe {
            match profile {
                AvFoundationProfile::H264Mp4 | AvFoundationProfile::H264Mov => {
                    AVAssetExportPresetHighestQuality
                }
                AvFoundationProfile::HevcMp4 | AvFoundationProfile::HevcMov => {
                    AVAssetExportPresetHEVCHighestQuality
                }
                AvFoundationProfile::ProRes422Mov => AVAssetExportPresetAppleProRes422LPCM,
            }
        };
        let compatible_presets =
            unsafe { AVAssetExportSession::exportPresetsCompatibleWithAsset(&composition) };
        if !compatible_presets.containsObject(preset) {
            return Err(MediaError::InvalidInput(format!(
                "profile '{}' is incompatible with this composition",
                profile.id()
            )));
        }
        let session = unsafe {
            AVAssetExportSession::exportSessionWithAsset_presetName(&composition, preset)
        }
        .ok_or_else(|| MediaError::Native("the selected export preset is unavailable".into()))?;
        let file_type = unsafe {
            if profile.is_mov() {
                AVFileTypeQuickTimeMovie
            } else {
                AVFileTypeMPEG4
            }
        }
        .ok_or_else(|| MediaError::Native("the selected export container is unavailable".into()))?;
        if !unsafe { session.supportedFileTypes() }.containsObject(file_type) {
            return Err(MediaError::Native(
                "this composition cannot be exported with the selected profile".into(),
            ));
        }
        let output_url = NSURL::fileURLWithPath(&NSString::from_str(&temp_string));
        let annotation_video_composition = annotation_settings
            .map(|settings| {
                annotation::build_video_composition(&composition, settings, clips, output_cursor_us)
            })
            .transpose()?;
        let source_frame_seconds = unsafe { CMTimeGetSeconds(video_source.minFrameDuration()) };
        let fastest_speed = clips.iter().map(|clip| clip.speed).fold(1.0_f64, f64::max);
        let needs_cap = settings.cadence == ExportCadence::Max60
            && (!source_frame_seconds.is_finite()
                || source_frame_seconds <= 0.0
                || source_frame_seconds / fastest_speed < 1.0 / 60.0);
        // Mixed-speed timelines use one export-wide frame duration when any segment
        // exceeds the ceiling because AVVideoComposition has one frame timing policy.
        let plain_capped_composition = if needs_cap && annotation_video_composition.is_none() {
            let composition = unsafe {
                AVMutableVideoComposition::videoCompositionWithPropertiesOfAsset(&composition)
            };
            unsafe {
                composition.setFrameDuration(CMTime::new(1, 60));
                composition.setSourceTrackIDForFrameTiming(0);
            }
            Some(composition)
        } else {
            None
        };
        if needs_cap {
            if let Some(annotation) = &annotation_video_composition {
                unsafe {
                    annotation
                        .video_composition
                        .setFrameDuration(CMTime::new(1, 60));
                    annotation
                        .video_composition
                        .setSourceTrackIDForFrameTiming(0);
                }
            }
        }
        let playback_metadata = if profile.is_mov() {
            let item = unsafe { AVMutableMetadataItem::metadataItem() };
            let identifier =
                unsafe { AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent }
                    .ok_or_else(|| {
                        MediaError::Native("full-frame-rate playback intent is unavailable".into())
                    })?;
            let data_type = unsafe { kCMMetadataBaseDataType_UInt8 };
            let data_type = NSString::from_str(&data_type.to_string());
            let value = NSNumber::numberWithUnsignedChar(1);
            unsafe {
                item.setIdentifier(Some(identifier));
                item.setDataType(Some(&data_type));
                item.setValue(Some(&value));
            }
            let item_ref: &AVMetadataItem = &item;
            Some(NSArray::from_slice(&[item_ref]))
        } else {
            None
        };
        unsafe {
            session.setOutputURL(Some(&output_url));
            session.setOutputFileType(Some(file_type));
            session.setShouldOptimizeForNetworkUse(true);
            if let Some(audio_mix) = &audio_mix {
                session.setAudioMix(Some(audio_mix));
            }
            if let Some(algorithm) = AVAudioTimePitchAlgorithmSpectral {
                session.setAudioTimePitchAlgorithm(algorithm);
            }
            if let Some(video_composition) = &annotation_video_composition {
                session.setVideoComposition(Some(&video_composition.video_composition));
            } else if let Some(video_composition) = &plain_capped_composition {
                session.setVideoComposition(Some(video_composition));
            }
            if let Some(metadata) = &playback_metadata {
                session.setMetadata(Some(metadata));
            }
        }

        let (finished_tx, finished_rx) = mpsc::channel();
        let completion = RcBlock::new(move || {
            let _ = finished_tx.send(());
        });
        unsafe { session.exportAsynchronouslyWithCompletionHandler(&completion) };

        let mut last_progress = 0.0_f32;
        loop {
            if cancel.load(Ordering::Acquire) {
                unsafe { session.cancelExport() };
            }
            let progress = unsafe { session.progress() }
                .clamp(0.0, 1.0)
                .max(last_progress);
            if progress > last_progress {
                last_progress = progress;
                on_progress(progress);
            }
            if finished_rx.recv_timeout(Duration::from_millis(100)).is_ok() {
                break;
            }
        }

        let status = unsafe { session.status() };
        if status == AVAssetExportSessionStatus::Completed {
            Ok(ExportOutcome::Completed)
        } else if status == AVAssetExportSessionStatus::Cancelled || cancel.load(Ordering::Acquire)
        {
            Ok(ExportOutcome::Cancelled)
        } else {
            let detail = unsafe { session.error() }
                .map(|error| describe_error(&error))
                .unwrap_or_else(|| format!("export ended with native status {}", status.0));
            Err(MediaError::Native(detail))
        }
    });

    match result {
        Ok(ExportOutcome::Completed) => {
            if let Err(source) = fs::rename(&temp, destination) {
                let _ = fs::remove_file(&temp);
                return Err(MediaError::Io {
                    action: "install completed export",
                    path: destination.to_path_buf(),
                    source,
                });
            }
            on_progress(1.0);
            Ok(ExportOutcome::Completed)
        }
        Ok(ExportOutcome::Cancelled) => {
            let _ = fs::remove_file(&temp);
            Ok(ExportOutcome::Cancelled)
        }
        Err(error) => {
            let _ = fs::remove_file(&temp);
            Err(error)
        }
    }
}

#[cfg(not(target_os = "macos"))]
#[allow(clippy::too_many_arguments)]
pub fn export_media_with_settings<F>(
    _source: &Path,
    _clips: &[ClipInput],
    _annotation_settings: Option<&AnnotationInput>,
    _destination: &Path,
    _settings: &ExportSettings,
    _export_id: &str,
    _cancel: Arc<AtomicBool>,
    _on_progress: F,
) -> Result<ExportOutcome, MediaError>
where
    F: FnMut(f32),
{
    Err(MediaError::UnsupportedPlatform)
}

#[cfg(test)]
pub fn export_media<F>(
    source: &Path,
    clips: &[ClipInput],
    annotation_settings: Option<&AnnotationInput>,
    destination: &Path,
    export_id: &str,
    cancel: Arc<AtomicBool>,
    on_progress: F,
) -> Result<ExportOutcome, MediaError>
where
    F: FnMut(f32),
{
    let settings = ExportSettings {
        profile_id: PROFILE_H264_MP4.into(),
        cadence: ExportCadence::Preserve,
    };
    export_media_with_settings(
        source,
        clips,
        annotation_settings,
        destination,
        &settings,
        export_id,
        cancel,
        on_progress,
    )
}

pub fn remove_abandoned_export_files(directory: &Path) -> Result<usize, MediaError> {
    let mut removed = 0;
    let entries = fs::read_dir(directory).map_err(|source| MediaError::Io {
        action: "scan export directory",
        path: directory.to_path_buf(),
        source,
    })?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        if name.starts_with('.')
            && name.contains(".videoedit-")
            && (name.ends_with(".mp4") || name.ends_with(".mov"))
            && fs::remove_file(&path).is_ok()
        {
            removed += 1;
        }
    }
    Ok(removed)
}

pub fn prune_preview_cache(directory: &Path, max_age: Duration) -> Result<usize, MediaError> {
    let mut removed = 0;
    let now = SystemTime::now();
    let entries = fs::read_dir(directory).map_err(|source| MediaError::Io {
        action: "scan preview cache",
        path: directory.to_path_buf(),
        source,
    })?;
    for entry in entries.flatten() {
        let path = entry.path();
        let is_mp4 = path.extension().and_then(|value| value.to_str()) == Some("mp4");
        let is_temporary = path
            .file_name()
            .and_then(|value| value.to_str())
            .is_some_and(|name| name.contains(".videoedit-"));
        let is_stale = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > max_age);
        if is_mp4 && !is_temporary && is_stale && fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::{
        asset,
        model::{AnnotationInput, AnnotationPosition, ClipInput},
    };
    use std::sync::atomic::AtomicBool;

    #[cfg(target_os = "macos")]
    fn audio_track_time_range_us(path: &Path) -> Option<(i64, i64)> {
        use objc2::rc::autoreleasepool;
        use objc2_av_foundation::{AVMediaTypeAudio, AVURLAsset};
        use objc2_core_media::CMTimeGetSeconds;
        use objc2_foundation::{NSString, NSURL};

        autoreleasepool(|_| {
            let path = NSString::from_str(path.to_str()?);
            let url = NSURL::fileURLWithPath(&path);
            let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };
            let audio_type =
                unsafe { AVMediaTypeAudio }.expect("audio media type should be available");
            let track = unsafe { asset.tracksWithMediaType(audio_type) }.firstObject()?;
            let range = unsafe { track.timeRange() };
            let start_us = (unsafe { CMTimeGetSeconds(range.start) } * 1_000_000.0).round() as i64;
            let duration_us =
                (unsafe { CMTimeGetSeconds(range.duration) } * 1_000_000.0).round() as i64;
            Some((start_us, duration_us))
        })
    }

    #[cfg(target_os = "macos")]
    fn video_rate_and_playback_intent(path: &Path) -> (f32, Option<u8>) {
        use objc2::rc::autoreleasepool;
        use objc2_av_foundation::{
            AVMediaTypeVideo, AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent,
            AVURLAsset,
        };
        use objc2_foundation::{NSNumber, NSString, NSURL};

        autoreleasepool(|_| {
            let path = NSString::from_str(path.to_str().unwrap());
            let url = NSURL::fileURLWithPath(&path);
            let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };
            let video_type = unsafe { AVMediaTypeVideo }.unwrap();
            let rate = unsafe { asset.tracksWithMediaType(video_type) }
                .firstObject()
                .map_or(0.0, |track| unsafe { track.nominalFrameRate() });
            let expected =
                unsafe { AVMetadataIdentifierQuickTimeMetadataFullFrameRatePlaybackIntent }
                    .unwrap();
            let intent = unsafe { asset.metadata() }.iter().find_map(|item| {
                let identifier = unsafe { item.identifier() }?;
                if !identifier.isEqualToString(expected) {
                    return None;
                }
                let value = unsafe { item.value() }?;
                value
                    .downcast_ref::<NSNumber>()
                    .map(NSNumber::unsignedCharValue)
            });
            (rate, intent)
        })
    }

    #[cfg(target_os = "macos")]
    struct FramePixels {
        width: usize,
        height: usize,
        bytes_per_row: usize,
        bytes: Vec<u8>,
    }

    #[cfg(target_os = "macos")]
    fn frame_pixels(path: &Path, time_us: i64) -> FramePixels {
        use objc2_av_foundation::{AVAssetImageGenerator, AVURLAsset};
        use objc2_core_graphics::{CGDataProvider, CGImage};
        use objc2_core_media::CMTime;
        use objc2_foundation::{NSString, NSURL};

        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()));
        let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };
        let generator = unsafe { AVAssetImageGenerator::assetImageGeneratorWithAsset(&asset) };
        unsafe { generator.setAppliesPreferredTrackTransform(true) };
        let image = unsafe {
            generator.copyCGImageAtTime_actualTime_error(
                CMTime::new(time_us, 1_000_000),
                std::ptr::null_mut(),
            )
        }
        .unwrap();
        assert_eq!(CGImage::bits_per_component(Some(&image)), 8);
        assert_eq!(CGImage::bits_per_pixel(Some(&image)), 32);
        let provider = CGImage::data_provider(Some(&image)).unwrap();
        let data = CGDataProvider::data(Some(&provider)).unwrap();
        FramePixels {
            width: CGImage::width(Some(&image)),
            height: CGImage::height(Some(&image)),
            bytes_per_row: CGImage::bytes_per_row(Some(&image)),
            bytes: unsafe { data.as_bytes_unchecked() }.to_vec(),
        }
    }

    #[cfg(target_os = "macos")]
    fn changed_pixels(
        baseline: &FramePixels,
        annotated: &FramePixels,
        expected: impl Fn(usize, usize) -> bool,
    ) -> (usize, usize, Vec<bool>) {
        assert_eq!(
            (baseline.width, baseline.height),
            (annotated.width, annotated.height)
        );
        let mut inside = 0;
        let mut outside = 0;
        let mut mask = vec![false; baseline.width * baseline.height];
        for y in 0..baseline.height {
            for x in 0..baseline.width {
                let offset = y * baseline.bytes_per_row + x * 4;
                let delta: u16 = (0..3)
                    .map(|component| {
                        baseline.bytes[offset + component]
                            .abs_diff(annotated.bytes[offset + component])
                            as u16
                    })
                    .sum();
                if delta > 80 {
                    mask[y * baseline.width + x] = true;
                    if expected(x, y) {
                        inside += 1;
                    } else {
                        outside += 1;
                    }
                }
            }
        }
        (inside, outside, mask)
    }

    #[cfg(target_os = "macos")]
    fn foreground_pixels(
        frame: &FramePixels,
        expected: impl Fn(usize, usize) -> bool,
    ) -> (usize, usize, Vec<bool>) {
        let background_offset = (frame.height - 1) * frame.bytes_per_row + (frame.width - 1) * 4;
        let mut inside = 0;
        let mut outside = 0;
        let mut mask = vec![false; frame.width * frame.height];
        for y in 0..frame.height {
            for x in 0..frame.width {
                let offset = y * frame.bytes_per_row + x * 4;
                let delta: u16 = (0..3)
                    .map(|component| {
                        frame.bytes[offset + component]
                            .abs_diff(frame.bytes[background_offset + component])
                            as u16
                    })
                    .sum();
                if delta > 80 {
                    mask[y * frame.width + x] = true;
                    if expected(x, y) {
                        inside += 1;
                    } else {
                        outside += 1;
                    }
                }
            }
        }
        (inside, outside, mask)
    }

    #[test]
    fn abandoned_temporary_exports_are_removed_without_touching_other_files() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(
            directory.path().join(".movie.videoedit-job.mp4"),
            b"partial",
        )
        .unwrap();
        fs::write(
            directory.path().join(".movie.videoedit-job.mov"),
            b"partial",
        )
        .unwrap();
        fs::write(directory.path().join("movie.mp4"), b"complete").unwrap();
        assert_eq!(remove_abandoned_export_files(directory.path()).unwrap(), 2);
        assert!(directory.path().join("movie.mp4").exists());
    }

    #[test]
    fn catalog_has_unique_backend_owned_profiles_and_a_valid_recommendation() {
        let catalog = export_profile_catalog();
        assert_eq!(catalog.profiles.len(), 5);
        let ids: std::collections::HashSet<_> =
            catalog.profiles.iter().map(|profile| &profile.id).collect();
        assert_eq!(ids.len(), catalog.profiles.len());
        assert!(catalog.profiles.iter().all(|profile| {
            profile.id.starts_with("avfoundation.")
                && matches!(profile.extension.as_str(), "mp4" | "mov")
                && profile.supported_cadences == [ExportCadence::Preserve, ExportCadence::Max60]
        }));
        let recommended = catalog
            .profiles
            .iter()
            .find(|profile| profile.id == catalog.recommended_settings.profile_id)
            .unwrap();
        assert_eq!(recommended.id, PROFILE_H264_MOV);
        assert_eq!(catalog.recommended_settings.cadence, ExportCadence::Max60);
        assert!(recommended.supports_playback_intent);
        assert!(
            !catalog
                .profiles
                .iter()
                .any(|profile| profile.id == "preview")
        );
    }

    #[test]
    fn export_settings_have_stable_closed_wire_values() {
        let settings = ExportSettings {
            profile_id: PROFILE_H264_MOV.into(),
            cadence: ExportCadence::Max60,
        };
        assert_eq!(
            serde_json::to_value(&settings).unwrap(),
            serde_json::json!({ "profileId": PROFILE_H264_MOV, "cadence": "max-60" })
        );
        assert!(
            serde_json::from_value::<ExportSettings>(
                serde_json::json!({ "profileId": PROFILE_H264_MOV, "cadence": "unbounded" })
            )
            .is_err()
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn avfoundation_profile_matrix_honors_cadence_and_playback_intent() {
        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars.mp4");
        let output_dir = tempfile::tempdir().unwrap();
        let clips = [ClipInput {
            id: "fast".into(),
            source_start_us: 0,
            source_end_us: 4_000_000,
            speed: 4.0,
        }];

        for profile in AvFoundationProfile::PUBLIC {
            for cadence in [ExportCadence::Preserve, ExportCadence::Max60] {
                let settings = ExportSettings {
                    profile_id: profile.id().into(),
                    cadence,
                };
                let destination = output_dir.path().join(format!(
                    "{}-{}.{}",
                    profile.id().replace('.', "-"),
                    if cadence == ExportCadence::Preserve {
                        "preserve"
                    } else {
                        "max-60"
                    },
                    profile.extension()
                ));
                let outcome = export_media_with_settings(
                    &fixture,
                    &clips,
                    None,
                    &destination,
                    &settings,
                    profile.id(),
                    Arc::new(AtomicBool::new(false)),
                    |_| {},
                )
                .unwrap_or_else(|error| panic!("{} {cadence:?}: {error}", profile.id()));
                assert_eq!(outcome, ExportOutcome::Completed);
                let (rate, intent) = video_rate_and_playback_intent(&destination);
                if cadence == ExportCadence::Preserve {
                    assert!(rate > 100.0, "{} preserve rate was {rate}", profile.id());
                } else {
                    assert!(rate <= 60.1, "{} capped rate was {rate}", profile.id());
                }
                assert_eq!(intent, profile.is_mov().then_some(1), "{}", profile.id());
            }
        }

        let annotation = AnnotationInput {
            font_family: "Helvetica".into(),
            font_size_px: 22,
            color: "#ffffff".into(),
            bold: true,
            position: AnnotationPosition::TopLeft,
            margin_px: 8,
        };
        for profile in [
            AvFoundationProfile::H264Mov,
            AvFoundationProfile::HevcMov,
            AvFoundationProfile::ProRes422Mov,
        ] {
            let settings = ExportSettings {
                profile_id: profile.id().into(),
                cadence: ExportCadence::Max60,
            };
            let baseline_path = output_dir.path().join(format!(
                "{}-max-60.{}",
                profile.id().replace('.', "-"),
                profile.extension()
            ));
            let annotated_path = output_dir.path().join(format!(
                "{}-annotated.{}",
                profile.id().replace('.', "-"),
                profile.extension()
            ));
            export_media_with_settings(
                &fixture,
                &clips,
                Some(&annotation),
                &annotated_path,
                &settings,
                "annotated-matrix",
                Arc::new(AtomicBool::new(false)),
                |_| {},
            )
            .unwrap_or_else(|error| panic!("annotated {}: {error}", profile.id()));
            if profile == AvFoundationProfile::ProRes422Mov {
                let exported = asset::inspect(&annotated_path).unwrap();
                assert_eq!((exported.width, exported.height), (320, 180));
                continue;
            }
            let baseline = frame_pixels(&baseline_path, 100_000);
            let annotated = frame_pixels(&annotated_path, 100_000);
            let (inside, outside, _) =
                changed_pixels(&baseline, &annotated, |x, y| x < 260 && y < 64);
            assert!(inside > 40, "{} annotation was not visible", profile.id());
            assert!(
                outside < 16,
                "{} annotation escaped its region",
                profile.id()
            );
        }
    }

    #[test]
    fn fresh_preview_cache_files_are_preserved() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(directory.path().join("preview.mp4"), b"complete").unwrap();
        assert_eq!(
            prune_preview_cache(directory.path(), Duration::from_secs(24 * 60 * 60)).unwrap(),
            0
        );
        assert!(directory.path().join("preview.mp4").exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn avfoundation_export_preserves_large_annotation_cue_sequences() {
        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars.mp4");
        let output_dir = tempfile::tempdir().unwrap();
        let annotated_destination = output_dir.path().join("large cue annotated.mp4");
        let clips: Vec<_> = (0..100)
            .map(|index| ClipInput {
                id: format!("clip-{index}"),
                source_start_us: 0,
                source_end_us: 4_000_000,
                speed: 16.0,
            })
            .collect();
        let annotation = AnnotationInput {
            font_family: "Helvetica".into(),
            font_size_px: 22,
            color: "#ffffff".into(),
            bold: true,
            position: AnnotationPosition::TopLeft,
            margin_px: 8,
        };

        export_media(
            &fixture,
            &clips,
            Some(&annotation),
            &annotated_destination,
            "large-cue-annotated",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();

        let masks: Vec<_> = [100_000, 200_000]
            .into_iter()
            .map(|time_us| {
                let (inside, outside, mask) = foreground_pixels(
                    &frame_pixels(&annotated_destination, time_us),
                    |x, y| x < 260 && y < 64,
                );
                assert!(
                    inside > 40,
                    "expected a visible intermediate label at {time_us}us; inside={inside}, outside={outside}"
                );
                assert!(
                    outside < 16,
                    "intermediate label escaped its region at {time_us}us: {outside}"
                );
                mask
            })
            .collect();
        let changed_shape_pixels = masks[0]
            .iter()
            .zip(&masks[1])
            .filter(|(left, right)| left != right)
            .count();
        assert!(
            changed_shape_pixels > 30,
            "expected intermediate labels to remain distinct in a large cue sequence"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn avfoundation_export_pipeline_handles_video_audio_and_cancellation() {
        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars.mp4");
        assert!(
            fixture.exists(),
            "regenerate fixtures with tests/fixtures/generate.swift"
        );
        let source = asset::inspect(&fixture).unwrap();
        assert!((source.duration_us - 4_000_000).abs() < 80_000);
        assert!(!source.has_audio);

        let output_dir = tempfile::tempdir().unwrap();
        let destination = output_dir.path().join("edited video.mp4");
        let clips = [
            ClipInput {
                id: "first".into(),
                source_start_us: 0,
                source_end_us: 1_000_000,
                speed: 1.0,
            },
            ClipInput {
                id: "last".into(),
                source_start_us: 2_000_000,
                source_end_us: 4_000_000,
                speed: 2.0,
            },
        ];
        let outcome = export_media(
            &fixture,
            &clips,
            None,
            &destination,
            "integration",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let exported = asset::inspect(&destination).unwrap();
        assert!((exported.duration_us - 2_000_000).abs() < 120_000);
        assert_eq!((exported.width, exported.height), (320, 180));

        let annotated_destination = output_dir.path().join("annotated video.mp4");
        let annotation = AnnotationInput {
            font_family: "Helvetica".into(),
            font_size_px: 22,
            color: "#ffffff".into(),
            bold: true,
            position: AnnotationPosition::TopLeft,
            margin_px: 8,
        };
        let outcome = export_media(
            &fixture,
            &clips,
            Some(&annotation),
            &annotated_destination,
            "annotated-integration",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let annotated = asset::inspect(&annotated_destination).unwrap();
        assert!((annotated.duration_us - 2_000_000).abs() < 120_000);
        assert_eq!((annotated.width, annotated.height), (320, 180));
        let mut annotation_masks = Vec::new();
        for time_us in [500_000, 1_250_000] {
            let baseline = frame_pixels(&destination, time_us);
            let annotated = frame_pixels(&annotated_destination, time_us);
            let (inside, outside, mask) =
                changed_pixels(&baseline, &annotated, |x, y| x < 260 && y < 64);
            assert!(
                inside > 40,
                "expected visible annotation pixels at {time_us}us; inside={inside}, outside={outside}"
            );
            assert!(
                outside < 16,
                "annotation pixels escaped the expected region at {time_us}us: {outside}"
            );
            annotation_masks.push(mask);
        }
        let changed_shape_pixels = annotation_masks[0]
            .iter()
            .zip(&annotation_masks[1])
            .filter(|(left, right)| left != right)
            .count();
        assert!(
            changed_shape_pixels > 30,
            "expected the burned-in label to change across the speed/timestamp boundary"
        );

        let portrait_fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars-portrait.mp4");
        let portrait_source = asset::inspect(&portrait_fixture).unwrap();
        assert_eq!((portrait_source.width, portrait_source.height), (180, 320));
        let portrait_clips = [ClipInput {
            id: "portrait".into(),
            source_start_us: 0,
            source_end_us: portrait_source.duration_us,
            speed: 1.0,
        }];
        let portrait_baseline = output_dir.path().join("portrait baseline.mp4");
        export_media(
            &portrait_fixture,
            &portrait_clips,
            None,
            &portrait_baseline,
            "portrait-baseline",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        let portrait_destination = output_dir.path().join("portrait annotated.mp4");
        let portrait_annotation = AnnotationInput {
            position: AnnotationPosition::BottomRight,
            ..annotation.clone()
        };
        export_media(
            &portrait_fixture,
            &portrait_clips,
            Some(&portrait_annotation),
            &portrait_destination,
            "portrait-annotated",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        let portrait_export = asset::inspect(&portrait_destination).unwrap();
        assert_eq!((portrait_export.width, portrait_export.height), (180, 320));
        let (inside, outside, _) = changed_pixels(
            &frame_pixels(&portrait_baseline, 500_000),
            &frame_pixels(&portrait_destination, 500_000),
            |_, y| y >= 256,
        );
        assert!(
            inside > 40,
            "expected portrait annotation pixels near the bottom edge"
        );
        assert!(
            outside < 16,
            "portrait annotation escaped its bottom region: {outside}"
        );

        let audio_fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars-audio.mp4");
        assert!(
            audio_fixture.exists(),
            "regenerate fixtures with tests/fixtures/generate.swift"
        );
        assert!(asset::inspect(&audio_fixture).unwrap().has_audio);

        let audio_output_dir = tempfile::tempdir().unwrap();
        let audio_destination = audio_output_dir.path().join("audio at 1.5x.mp4");
        let outcome = export_media(
            &audio_fixture,
            &[ClipInput {
                id: "all".into(),
                source_start_us: 0,
                source_end_us: 4_000_000,
                speed: 1.5,
            }],
            Some(&annotation),
            &audio_destination,
            "audio-integration",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let exported = asset::inspect(&audio_destination).unwrap();
        assert!(exported.has_audio);
        assert!((exported.duration_us - 2_666_667).abs() < 120_000);

        let cutoff_destination = audio_output_dir.path().join("audio at cutoff speed.mp4");
        let outcome = export_media(
            &audio_fixture,
            &[ClipInput {
                id: "all".into(),
                source_start_us: 0,
                source_end_us: 4_000_000,
                speed: 8.0,
            }],
            None,
            &cutoff_destination,
            "cutoff-speed-integration",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let exported = asset::inspect(&cutoff_destination).unwrap();
        assert!(exported.has_audio);
        assert!(
            (exported.duration_us - 500_000).abs() < 120_000,
            "unexpected cutoff export duration: {}",
            exported.duration_us
        );

        let max_speed_destination = audio_output_dir.path().join("silent at maximum speed.mp4");
        let outcome = export_media(
            &audio_fixture,
            &[ClipInput {
                id: "all".into(),
                source_start_us: 0,
                source_end_us: 4_000_000,
                speed: 128.0,
            }],
            None,
            &max_speed_destination,
            "max-speed-integration",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let exported = asset::inspect(&max_speed_destination).unwrap();
        assert!(!exported.has_audio);
        assert!(
            (exported.duration_us - 125_000).abs() < 120_000,
            "expected maximum-speed duration near 125000us, got {}us",
            exported.duration_us
        );

        let preserved_destination = output_dir.path().join("preserved after failure.mp4");
        fs::write(&preserved_destination, b"prior export").unwrap();
        let missing_font = AnnotationInput {
            font_family: "VideoEdit Missing Font Family".into(),
            ..annotation.clone()
        };
        assert!(
            export_media(
                &fixture,
                &clips,
                Some(&missing_font),
                &preserved_destination,
                "missing-font",
                Arc::new(AtomicBool::new(false)),
                |_| {},
            )
            .is_err()
        );
        assert_eq!(fs::read(&preserved_destination).unwrap(), b"prior export");
        assert!(
            !output_dir
                .path()
                .join(".preserved after failure.videoedit-missing-font.mp4")
                .exists()
        );

        // Run cancellation last because AVFoundation can report it before the
        // hardware encoder service is fully idle.
        let output_dir = tempfile::tempdir().unwrap();
        let destination = output_dir.path().join("cancelled.mp4");
        let cancelled = Arc::new(AtomicBool::new(true));
        let outcome = export_media(
            &fixture,
            &[ClipInput {
                id: "all".into(),
                source_start_us: 0,
                source_end_us: 4_000_000,
                speed: 1.0,
            }],
            Some(&annotation),
            &destination,
            "cancel-integration",
            cancelled,
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Cancelled);
        assert!(!destination.exists());
        assert!(
            !output_dir
                .path()
                .join(".cancelled.videoedit-cancel-integration.mp4")
                .exists()
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn avfoundation_mixed_audio_cutoff_keeps_later_audio_aligned() {
        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars-audio.mp4");
        let output_dir = tempfile::tempdir().unwrap();
        let destination = output_dir.path().join("mixed audio cutoff.mp4");
        let clips = [
            ClipInput {
                id: "silent-first".into(),
                source_start_us: 0,
                source_end_us: 2_000_000,
                speed: 8.01,
            },
            ClipInput {
                id: "audible-last".into(),
                source_start_us: 2_000_000,
                source_end_us: 4_000_000,
                speed: 1.0,
            },
        ];
        let outcome = export_media(
            &fixture,
            &clips,
            None,
            &destination,
            "mixed-audio-isolation",
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        assert_eq!(outcome, ExportOutcome::Completed);
        let exported = asset::inspect(&destination).unwrap();
        assert!(exported.has_audio);
        let (audio_start_us, audio_duration_us) = audio_track_time_range_us(&destination).unwrap();
        assert!(audio_start_us.abs() < 30_000);
        assert!((audio_duration_us - 2_249_688).abs() < 120_000);
        assert!((exported.duration_us - 2_249_688).abs() < 120_000);
    }
}
