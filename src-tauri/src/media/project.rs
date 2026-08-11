use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use super::{
    annotation::validate_annotation_fields,
    error::MediaError,
    model::{AnnotationInput, ClipInput},
    paths::SourceFingerprint,
    validate::validate_project_clips,
};

const PROJECT_FORMAT: &str = "videoedit-project";
const PROJECT_VERSION: u64 = 2;
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectData {
    pub source_path: PathBuf,
    pub source_fingerprint: SourceFingerprint,
    pub source_duration_us: i64,
    pub clips: Vec<ClipInput>,
    pub annotation: Option<AnnotationInput>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectDocumentV1 {
    format: String,
    version: u64,
    source: ProjectSourceV1,
    timeline: ProjectTimelineV1,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectSourceV1 {
    path: String,
    size_bytes: u64,
    modified_unix_ns: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectTimelineV1 {
    source_duration_us: i64,
    clips: Vec<ClipInput>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectDocumentV2 {
    format: String,
    version: u64,
    source: ProjectSourceV1,
    timeline: ProjectTimelineV2,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectTimelineV2 {
    source_duration_us: i64,
    clips: Vec<ClipInput>,
    #[serde(deserialize_with = "deserialize_annotation")]
    annotation: Option<AnnotationInput>,
}

fn deserialize_annotation<'de, D>(deserializer: D) -> Result<Option<AnnotationInput>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::deserialize(deserializer)
}

fn invalid_project(message: impl Into<String>) -> MediaError {
    MediaError::InvalidProject(message.into())
}

fn validate_data(data: &ProjectData) -> Result<(), MediaError> {
    if !data.source_path.is_absolute() {
        return Err(invalid_project("the source path must be absolute"));
    }
    if data.source_duration_us <= 0 || data.source_duration_us > MAX_SAFE_INTEGER {
        return Err(invalid_project(
            "the source duration must be a positive JavaScript-safe integer",
        ));
    }
    validate_project_clips(&data.clips, data.source_duration_us)
        .map_err(|error| invalid_project(error.to_string()))?;
    if let Some(annotation) = &data.annotation {
        validate_annotation_fields(annotation)
            .map_err(|error| invalid_project(error.to_string()))?;
    }
    Ok(())
}

fn project_data(
    source: ProjectSourceV1,
    source_duration_us: i64,
    clips: Vec<ClipInput>,
    annotation: Option<AnnotationInput>,
) -> Result<ProjectData, MediaError> {
    let modified_ns = source
        .modified_unix_ns
        .parse::<u128>()
        .map_err(|_| invalid_project("the source modification time is invalid"))?;
    let data = ProjectData {
        source_path: PathBuf::from(source.path),
        source_fingerprint: SourceFingerprint {
            size: source.size_bytes,
            modified_ns,
        },
        source_duration_us,
        clips,
        annotation,
    };
    validate_data(&data)?;
    Ok(data)
}

pub fn parse_document(contents: &[u8]) -> Result<ProjectData, MediaError> {
    let value: serde_json::Value = serde_json::from_slice(contents)
        .map_err(|error| invalid_project(format!("could not parse JSON: {error}")))?;
    let object = value
        .as_object()
        .ok_or_else(|| invalid_project("the top-level value must be an object"))?;
    let format = object
        .get("format")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| invalid_project("the format marker is missing or invalid"))?;
    if format != PROJECT_FORMAT {
        return Err(invalid_project("the format marker is not recognized"));
    }
    let version = object
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| invalid_project("the project version is missing or invalid"))?;
    match version {
        1 => {
            let document: ProjectDocumentV1 = serde_json::from_value(value).map_err(|error| {
                invalid_project(format!("the version 1 schema is invalid: {error}"))
            })?;
            project_data(
                document.source,
                document.timeline.source_duration_us,
                document.timeline.clips,
                None,
            )
        }
        2 => {
            let document: ProjectDocumentV2 = serde_json::from_value(value).map_err(|error| {
                invalid_project(format!("the version 2 schema is invalid: {error}"))
            })?;
            project_data(
                document.source,
                document.timeline.source_duration_us,
                document.timeline.clips,
                document.timeline.annotation,
            )
        }
        _ => Err(MediaError::UnsupportedProjectVersion(version)),
    }
}

fn serialize_document(data: &ProjectData) -> Result<Vec<u8>, MediaError> {
    validate_data(data)?;
    let source_path = data
        .source_path
        .to_str()
        .ok_or_else(|| invalid_project("the source path is not valid UTF-8"))?;
    let document = ProjectDocumentV2 {
        format: PROJECT_FORMAT.into(),
        version: PROJECT_VERSION,
        source: ProjectSourceV1 {
            path: source_path.into(),
            size_bytes: data.source_fingerprint.size,
            modified_unix_ns: data.source_fingerprint.modified_ns.to_string(),
        },
        timeline: ProjectTimelineV2 {
            source_duration_us: data.source_duration_us,
            clips: data.clips.clone(),
            annotation: data.annotation.clone(),
        },
    };
    let mut serialized = serde_json::to_vec_pretty(&document)
        .map_err(|error| invalid_project(format!("could not serialize JSON: {error}")))?;
    serialized.push(b'\n');
    Ok(serialized)
}

fn has_project_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("videoedit"))
}

pub fn canonical_project_path(path: &Path) -> Result<PathBuf, MediaError> {
    if !has_project_extension(path) {
        return Err(invalid_project("choose a .videoedit project file"));
    }
    let canonical = fs::canonicalize(path).map_err(|source| MediaError::Io {
        action: "open project",
        path: path.to_path_buf(),
        source,
    })?;
    if !canonical.is_file() {
        return Err(invalid_project("the selected project is not a file"));
    }
    Ok(canonical)
}

pub fn normalize_project_destination(path: &Path) -> Result<PathBuf, MediaError> {
    if !has_project_extension(path) {
        return Err(invalid_project(
            "the project destination must end in .videoedit",
        ));
    }
    let parent = path
        .parent()
        .ok_or_else(|| invalid_project("the project destination has no parent directory"))?;
    let canonical_parent = fs::canonicalize(parent).map_err(|source| MediaError::Io {
        action: "open project directory",
        path: parent.to_path_buf(),
        source,
    })?;
    let file_name = path
        .file_name()
        .ok_or_else(|| invalid_project("the project destination has no file name"))?;
    let normalized = canonical_parent.join(file_name);
    if normalized.is_dir() {
        return Err(invalid_project("the project destination is a directory"));
    }
    Ok(normalized)
}

pub fn load_project(path: &Path) -> Result<(PathBuf, ProjectData), MediaError> {
    let project_path = canonical_project_path(path)?;
    let contents = fs::read(&project_path).map_err(|source| MediaError::Io {
        action: "read project",
        path: project_path.clone(),
        source,
    })?;
    let data = parse_document(&contents)?;
    Ok((project_path, data))
}

pub fn save_project(path: &Path, data: &ProjectData) -> Result<PathBuf, MediaError> {
    let destination = normalize_project_destination(path)?;
    let serialized = serialize_document(data)?;
    let parent = destination
        .parent()
        .ok_or_else(|| invalid_project("the project destination has no parent directory"))?;
    let stem = destination
        .file_stem()
        .map(|value| value.to_string_lossy())
        .unwrap_or_else(|| "project".into());
    let temporary = parent.join(format!(".{stem}.videoedit-{}.tmp", Uuid::new_v4()));

    let result = (|| -> Result<(), MediaError> {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)
            .map_err(|source| MediaError::Io {
                action: "create temporary project",
                path: temporary.clone(),
                source,
            })?;
        file.write_all(&serialized)
            .map_err(|source| MediaError::Io {
                action: "write temporary project",
                path: temporary.clone(),
                source,
            })?;
        file.sync_all().map_err(|source| MediaError::Io {
            action: "sync temporary project",
            path: temporary.clone(),
            source,
        })?;
        drop(file);
        fs::rename(&temporary, &destination).map_err(|source| MediaError::Io {
            action: "install project",
            path: destination.clone(),
            source,
        })?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result?;
    Ok(destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::model::AnnotationPosition;

    fn clip(id: &str, start: i64, end: i64, speed: f64) -> ClipInput {
        ClipInput {
            id: id.into(),
            source_start_us: start,
            source_end_us: end,
            speed,
        }
    }

    fn data(source_path: PathBuf, clips: Vec<ClipInput>) -> ProjectData {
        ProjectData {
            source_path,
            source_fingerprint: SourceFingerprint {
                size: 4_821_930_400,
                modified_ns: 1_786_183_265_123_456_789,
            },
            source_duration_us: 12_000_000,
            clips,
            annotation: None,
        }
    }

    #[test]
    fn writes_version_two_and_round_trips_custom_speed_and_empty_timeline() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("r\u{e9}cording source.mov");
        fs::write(&source, b"source").unwrap();
        let project = directory.path().join("edit session.videoedit");
        let expected = data(
            fs::canonicalize(&source).unwrap(),
            vec![
                clip("first", 0, 4_000_000, 1.25),
                clip("last", 7_000_000, 12_000_000, 128.0),
            ],
        );

        assert_eq!(
            save_project(&project, &expected).unwrap(),
            normalize_project_destination(&project).unwrap()
        );
        let contents = fs::read_to_string(&project).unwrap();
        assert!(contents.ends_with("}\n"));
        assert!(contents.contains("\"format\": \"videoedit-project\""));
        assert!(contents.contains("\"version\": 2"));
        assert!(contents.contains("\"annotation\": null"));
        assert!(contents.contains("\"modifiedUnixNs\": \"1786183265123456789\""));
        let (_, loaded) = load_project(&project).unwrap();
        assert_eq!(loaded, expected);

        let annotated = ProjectData {
            annotation: Some(AnnotationInput {
                font_family: "Helvetica".into(),
                font_size_px: 52,
                color: "#7fd1b9".into(),
                bold: true,
                position: AnnotationPosition::TopCenter,
                margin_px: 24,
            }),
            ..expected.clone()
        };
        save_project(&project, &annotated).unwrap();
        let contents = fs::read_to_string(&project).unwrap();
        assert!(contents.contains("\"fontFamily\": \"Helvetica\""));
        assert!(contents.contains("\"position\": \"top-center\""));
        assert_eq!(load_project(&project).unwrap().1, annotated);

        let empty = data(fs::canonicalize(&source).unwrap(), vec![]);
        save_project(&project, &empty).unwrap();
        assert_eq!(load_project(&project).unwrap().1, empty);
        assert_eq!(
            fs::read_dir(directory.path())
                .unwrap()
                .filter_map(Result::ok)
                .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
                .count(),
            0
        );
    }

    #[test]
    fn rejects_wrong_marker_version_unknown_fields_and_invalid_values() {
        let base = r#"{
          "format":"videoedit-project",
          "version":1,
          "source":{"path":"/tmp/source.mov","sizeBytes":4,"modifiedUnixNs":"5"},
          "timeline":{"sourceDurationUs":1000000,"clips":[]}
        }"#;
        assert!(parse_document(base.as_bytes()).is_ok());
        assert_eq!(parse_document(base.as_bytes()).unwrap().annotation, None);
        assert!(matches!(
            parse_document(base.replace("videoedit-project", "other").as_bytes()),
            Err(MediaError::InvalidProject(_))
        ));
        assert!(matches!(
            parse_document(base.replace("\"version\":1", "\"version\":3").as_bytes()),
            Err(MediaError::UnsupportedProjectVersion(3))
        ));
        assert!(matches!(
            parse_document(
                base.replace("\"clips\":[]", "\"clips\":[],\"extra\":true")
                    .as_bytes()
            ),
            Err(MediaError::InvalidProject(_))
        ));
        assert!(matches!(
            parse_document(base.replace("\"5\"", "\"invalid\"").as_bytes()),
            Err(MediaError::InvalidProject(_))
        ));
        assert!(matches!(
            parse_document(base.replace("1000000", "9007199254740992").as_bytes()),
            Err(MediaError::InvalidProject(_))
        ));
        let version_two = base
            .replace("\"version\":1", "\"version\":2")
            .replace("\"clips\":[]", "\"clips\":[],\"annotation\":null");
        assert!(parse_document(version_two.as_bytes()).is_ok());
        assert!(matches!(
            parse_document(
                version_two
                    .replace("\"annotation\":null", "\"annotation\":null,\"extra\":true")
                    .as_bytes()
            ),
            Err(MediaError::InvalidProject(_))
        ));
        assert!(matches!(
            parse_document(version_two.replace(",\"annotation\":null", "").as_bytes()),
            Err(MediaError::InvalidProject(_))
        ));
    }

    #[test]
    fn rejects_invalid_destinations_without_replacing_an_existing_project() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.mov");
        fs::write(&source, b"source").unwrap();
        let project = directory.path().join("session.videoedit");
        let original = data(fs::canonicalize(&source).unwrap(), vec![]);
        save_project(&project, &original).unwrap();
        let before = fs::read(&project).unwrap();

        assert!(save_project(&directory.path().join("session.json"), &original).is_err());
        assert!(save_project(directory.path(), &original).is_err());
        assert_eq!(fs::read(&project).unwrap(), before);
    }
}
