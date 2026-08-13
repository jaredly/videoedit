use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::asset::AssetMetadata;

pub const MIN_CLIP_DURATION_US: i64 = 10_000;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExportCadence {
    Preserve,
    #[serde(rename = "max-60")]
    Max60,
}

#[derive(Clone, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportSettings {
    pub profile_id: String,
    pub cadence: ExportCadence,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProfile {
    pub id: String,
    pub backend_id: String,
    pub label: String,
    pub extension: String,
    pub container_label: String,
    pub video_label: String,
    pub audio_label: String,
    pub supports_playback_intent: bool,
    pub supported_cadences: Vec<ExportCadence>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProfileCatalog {
    pub profiles: Vec<ExportProfile>,
    pub recommended_settings: ExportSettings,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipInput {
    pub id: String,
    pub source_start_us: i64,
    pub source_end_us: i64,
    pub speed: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum AnnotationPosition {
    TopLeft,
    TopCenter,
    TopRight,
    LeftCenter,
    Center,
    RightCenter,
    BottomLeft,
    BottomCenter,
    BottomRight,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnotationInput {
    pub font_family: String,
    pub font_size_px: i64,
    pub color: String,
    pub bold: bool,
    pub position: AnnotationPosition,
    pub margin_px: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationFontOption {
    pub family: String,
    pub supports_bold: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaDescriptor {
    pub media_id: String,
    pub name: String,
    pub preview_path: String,
    pub duration_us: i64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub name: String,
    pub path: PathBuf,
}

impl ProjectInfo {
    pub fn new(path: PathBuf) -> Self {
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Untitled.videoedit".into());
        Self { name, path }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedProject {
    pub media: MediaDescriptor,
    pub project: ProjectInfo,
    pub clips: Vec<ClipInput>,
    pub annotation: Option<AnnotationInput>,
}

impl MediaDescriptor {
    pub fn new(media_id: String, path: &std::path::Path, metadata: AssetMetadata) -> Self {
        Self {
            media_id,
            name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Untitled video".into()),
            preview_path: path.to_string_lossy().into_owned(),
            duration_us: metadata.duration_us,
            width: metadata.width,
            height: metadata.height,
            has_audio: metadata.has_audio,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub export_id: String,
    pub progress: f32,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub destination: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStarted {
    pub export_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewPreparation {
    pub export_id: Option<String>,
    pub preview_path: Option<PathBuf>,
}
