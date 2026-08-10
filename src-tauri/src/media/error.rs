use std::path::PathBuf;

use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum MediaError {
    #[cfg(not(target_os = "macos"))]
    #[error("native media support is available only on macOS")]
    UnsupportedPlatform,
    #[error("{0}")]
    InvalidInput(String),
    #[error("invalid VideoEdit project: {0}")]
    InvalidProject(String),
    #[error("VideoEdit project version {0} is not supported")]
    UnsupportedProjectVersion(u64),
    #[error("the selected media is no longer registered")]
    StaleMedia,
    #[error("the source file changed after it was opened")]
    SourceChanged,
    #[error("another export is already running for this media")]
    ExportConflict,
    #[error("another project save is already running for this media")]
    ProjectSaveConflict,
    #[error("the export job does not exist")]
    UnknownExport,
    #[error("{action} failed for {}: {source}", path.display())]
    Io {
        action: &'static str,
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("AVFoundation: {0}")]
    Native(String),
}

impl MediaError {
    pub fn code(&self) -> &'static str {
        match self {
            #[cfg(not(target_os = "macos"))]
            Self::UnsupportedPlatform => "unsupported_platform",
            Self::InvalidInput(_) => "invalid_input",
            Self::InvalidProject(_) => "invalid_project",
            Self::UnsupportedProjectVersion(_) => "unsupported_project_version",
            Self::StaleMedia => "stale_media",
            Self::SourceChanged => "source_changed",
            Self::ExportConflict => "export_conflict",
            Self::ProjectSaveConflict => "project_save_conflict",
            Self::UnknownExport => "unknown_export",
            Self::Io { .. } => "io_error",
            Self::Native(_) => "native_error",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl From<MediaError> for CommandError {
    fn from(error: MediaError) -> Self {
        Self {
            code: error.code(),
            message: error.to_string(),
        }
    }
}
