use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use super::error::MediaError;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SourceFingerprint {
    pub size: u64,
    pub modified_ns: u128,
}

pub fn canonical_source(path: &Path) -> Result<PathBuf, MediaError> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase);
    if !matches!(extension.as_deref(), Some("mp4" | "mov")) {
        return Err(MediaError::InvalidInput("choose an MP4 or MOV file".into()));
    }
    fs::canonicalize(path).map_err(|source| MediaError::Io {
        action: "open source",
        path: path.to_path_buf(),
        source,
    })
}

pub fn fingerprint(path: &Path) -> Result<SourceFingerprint, MediaError> {
    let metadata = fs::metadata(path).map_err(|source| MediaError::Io {
        action: "read source metadata",
        path: path.to_path_buf(),
        source,
    })?;
    let modified_ns = metadata
        .modified()
        .map_err(|source| MediaError::Io {
            action: "read source modification time",
            path: path.to_path_buf(),
            source,
        })?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    Ok(SourceFingerprint {
        size: metadata.len(),
        modified_ns,
    })
}

pub fn validate_destination(
    source: &Path,
    destination: &Path,
    expected_extension: &str,
) -> Result<PathBuf, MediaError> {
    if destination
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
        != Some(&expected_extension.to_ascii_lowercase())
    {
        return Err(MediaError::InvalidInput(format!(
            "export destination must end in .{expected_extension}"
        )));
    }
    let parent = destination.parent().ok_or_else(|| {
        MediaError::InvalidInput("export destination has no parent directory".into())
    })?;
    let canonical_parent = fs::canonicalize(parent).map_err(|source| MediaError::Io {
        action: "open export directory",
        path: parent.to_path_buf(),
        source,
    })?;
    let file_name = destination
        .file_name()
        .ok_or_else(|| MediaError::InvalidInput("export destination has no file name".into()))?;
    let normalized = canonical_parent.join(file_name);
    if normalized == source {
        return Err(MediaError::InvalidInput(
            "the export cannot replace its source".into(),
        ));
    }
    Ok(normalized)
}

pub fn temporary_destination(destination: &Path, id: &str) -> Result<PathBuf, MediaError> {
    let parent = destination.parent().ok_or_else(|| {
        MediaError::InvalidInput("export destination has no parent directory".into())
    })?;
    let file_name = destination
        .file_stem()
        .map(|value| value.to_string_lossy())
        .unwrap_or_else(|| "export".into());
    let extension = destination
        .extension()
        .and_then(|value| value.to_str())
        .ok_or_else(|| MediaError::InvalidInput("export destination has no extension".into()))?;
    Ok(parent.join(format!(".{file_name}.videoedit-{id}.{extension}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_safe_destinations_and_rejects_source_aliases() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.mp4");
        fs::write(&source, b"fixture").unwrap();
        let source = canonical_source(&source).unwrap();
        assert!(validate_destination(&source, &source, "mp4").is_err());
        assert_eq!(
            validate_destination(&source, &directory.path().join("new video.mp4"), "mp4").unwrap(),
            fs::canonicalize(directory.path())
                .unwrap()
                .join("new video.mp4")
        );
        assert_eq!(
            validate_destination(
                &source,
                &directory.path().join("r\u{e9}sultat final.mp4"),
                "mp4"
            )
            .unwrap(),
            fs::canonicalize(directory.path())
                .unwrap()
                .join("r\u{e9}sultat final.mp4")
        );
        assert!(validate_destination(&source, &directory.path().join("video.mov"), "mp4").is_err());
        assert!(validate_destination(&source, &directory.path().join("video.MOV"), "mov").is_ok());
        assert_eq!(
            temporary_destination(&directory.path().join("video.mov"), "job").unwrap(),
            directory.path().join(".video.videoedit-job.mov")
        );
    }
}
