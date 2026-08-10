#![allow(deprecated)]

use std::path::Path;

use serde::Serialize;

use super::error::MediaError;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetMetadata {
    pub duration_us: i64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
}

#[cfg(target_os = "macos")]
pub fn inspect(path: &Path) -> Result<AssetMetadata, MediaError> {
    use objc2::rc::autoreleasepool;
    use objc2_av_foundation::{AVMediaTypeAudio, AVMediaTypeVideo, AVURLAsset};
    use objc2_core_media::CMTimeGetSeconds;
    use objc2_foundation::{NSString, NSURL};

    let path = path
        .to_str()
        .ok_or_else(|| MediaError::InvalidInput("the source path is not valid UTF-8".into()))?;

    autoreleasepool(|_| {
        let native_path = NSString::from_str(path);
        let url = NSURL::fileURLWithPath(&native_path);
        // Safety: the URL and asset remain retained for the duration of this worker operation.
        let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };

        // The legacy synchronous getters are intentionally isolated here for macOS 13 support.
        if unsafe { asset.hasProtectedContent() } {
            return Err(MediaError::InvalidInput(
                "protected media is not supported".into(),
            ));
        }
        if !unsafe { asset.isPlayable() } {
            return Err(MediaError::InvalidInput(
                "AVFoundation cannot play this file".into(),
            ));
        }
        if !unsafe { asset.isExportable() } {
            return Err(MediaError::InvalidInput(
                "AVFoundation cannot export this file".into(),
            ));
        }

        let seconds = unsafe { CMTimeGetSeconds(asset.duration()) };
        if !seconds.is_finite() || seconds <= 0.0 || seconds > i64::MAX as f64 / 1_000_000.0 {
            return Err(MediaError::InvalidInput(
                "the media duration is invalid".into(),
            ));
        }

        let video_type = unsafe { AVMediaTypeVideo }
            .ok_or_else(|| MediaError::Native("video media type is unavailable".into()))?;
        let audio_type = unsafe { AVMediaTypeAudio }
            .ok_or_else(|| MediaError::Native("audio media type is unavailable".into()))?;
        let video_tracks = unsafe { asset.tracksWithMediaType(video_type) };
        let video_track = video_tracks
            .firstObject()
            .ok_or_else(|| MediaError::InvalidInput("the file has no video track".into()))?;
        let audio_tracks = unsafe { asset.tracksWithMediaType(audio_type) };

        let natural_size = unsafe { video_track.naturalSize() };
        let transform = unsafe { video_track.preferredTransform() };
        let rotated = transform.b.abs() > 0.5 || transform.c.abs() > 0.5;
        let (width, height) = if rotated {
            (natural_size.height.abs(), natural_size.width.abs())
        } else {
            (natural_size.width.abs(), natural_size.height.abs())
        };

        if !width.is_finite() || !height.is_finite() || width < 1.0 || height < 1.0 {
            return Err(MediaError::InvalidInput(
                "the video dimensions are invalid".into(),
            ));
        }

        Ok(AssetMetadata {
            duration_us: (seconds * 1_000_000.0).round() as i64,
            width: width.round() as u32,
            height: height.round() as u32,
            has_audio: audio_tracks.firstObject().is_some(),
        })
    })
}

#[cfg(not(target_os = "macos"))]
pub fn inspect(_path: &Path) -> Result<AssetMetadata, MediaError> {
    Err(MediaError::UnsupportedPlatform)
}
