use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

use crate::media::{
    annotation::validate_annotation,
    asset,
    error::{CommandError, MediaError},
    executor,
    model::{AnnotationInput, ClipInput, LoadedProject, MediaDescriptor, ProjectInfo},
    paths::{SourceFingerprint, canonical_source, fingerprint},
    project::{self, ProjectData},
    registry::{AppState, MediaRecord},
    validate::validate_project_clips,
};

struct PreparedProject {
    project_path: PathBuf,
    source_path: PathBuf,
    source_fingerprint: SourceFingerprint,
    loaded: LoadedProject,
}

fn prepare_project(path: &Path) -> Result<PreparedProject, MediaError> {
    let (project_path, data) = project::load_project(path)?;
    let source_path = canonical_source(&data.source_path)?;
    let source_fingerprint = fingerprint(&source_path)?;
    if source_fingerprint != data.source_fingerprint {
        return Err(MediaError::SourceChanged);
    }

    let worker_path = source_path.clone();
    let metadata = executor::run(move || asset::inspect(&worker_path))?;
    if metadata.duration_us != data.source_duration_us {
        return Err(MediaError::SourceChanged);
    }
    validate_project_clips(&data.clips, metadata.duration_us)
        .map_err(|error| MediaError::InvalidProject(error.to_string()))?;
    if let Some(annotation) = &data.annotation {
        validate_annotation(annotation, metadata.width, metadata.height)
            .map_err(|error| MediaError::InvalidProject(error.to_string()))?;
    }
    let committed_fingerprint = fingerprint(&source_path)?;
    if committed_fingerprint != data.source_fingerprint {
        return Err(MediaError::SourceChanged);
    }

    let media_id = Uuid::new_v4().to_string();
    let descriptor = MediaDescriptor::new(media_id, &source_path, metadata);
    Ok(PreparedProject {
        project_path: project_path.clone(),
        source_path,
        source_fingerprint: committed_fingerprint,
        loaded: LoadedProject {
            media: descriptor,
            project: ProjectInfo::new(project_path),
            clips: data.clips,
            annotation: data.annotation,
        },
    })
}

fn write_project_for_record(
    record: &MediaRecord,
    clips: Vec<ClipInput>,
    annotation: Option<AnnotationInput>,
    destination: &Path,
) -> Result<ProjectInfo, MediaError> {
    if fingerprint(&record.path)? != record.fingerprint {
        return Err(MediaError::SourceChanged);
    }
    validate_project_clips(&clips, record.descriptor.duration_us)
        .map_err(|error| MediaError::InvalidProject(error.to_string()))?;
    if let Some(annotation) = &annotation {
        validate_annotation(
            annotation,
            record.descriptor.width,
            record.descriptor.height,
        )
        .map_err(|error| MediaError::InvalidProject(error.to_string()))?;
    }
    let saved_path = project::save_project(
        destination,
        &ProjectData {
            source_path: record.path.clone(),
            source_fingerprint: record.fingerprint.clone(),
            source_duration_us: record.descriptor.duration_us,
            clips,
            annotation,
        },
    )?;
    Ok(ProjectInfo::new(saved_path))
}

#[tauri::command]
pub async fn open_project(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<LoadedProject>, CommandError> {
    let selected = app
        .dialog()
        .file()
        .add_filter("VideoEdit project", &["videoedit"])
        .set_title("Open project")
        .blocking_pick_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|error| MediaError::InvalidProject(error.to_string()))?;
    let prepared = prepare_project(&selected)?;
    app.asset_protocol_scope()
        .allow_file(&prepared.source_path)
        .map_err(|error| {
            MediaError::Native(format!("could not authorize the project source: {error}"))
        })?;
    state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .register_media(
            prepared.source_path,
            prepared.loaded.media.clone(),
            prepared.source_fingerprint,
            Some(prepared.project_path),
        );
    Ok(Some(prepared.loaded))
}

#[tauri::command]
pub async fn save_project(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
    clips: Vec<ClipInput>,
    annotation: Option<AnnotationInput>,
) -> Result<Option<ProjectInfo>, CommandError> {
    let record = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .start_project_save(&media_id)?;

    let result = (|| -> Result<Option<ProjectInfo>, MediaError> {
        let destination = if let Some(project_path) = &record.project_path {
            project_path.clone()
        } else {
            let suggested = format!(
                "{}.videoedit",
                record
                    .path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .unwrap_or("video")
            );
            let selected = app
                .dialog()
                .file()
                .add_filter("VideoEdit project", &["videoedit"])
                .set_file_name(suggested)
                .set_title("Save project")
                .blocking_save_file();
            let Some(selected) = selected else {
                return Ok(None);
            };
            selected
                .into_path()
                .map_err(|error| MediaError::InvalidProject(error.to_string()))?
        };
        write_project_for_record(&record, clips, annotation, &destination).map(Some)
    })();

    let project_path = result
        .as_ref()
        .ok()
        .and_then(|saved| saved.as_ref())
        .map(|saved| saved.path.clone());
    let finish_result = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .finish_project_save(&media_id, project_path);
    if result.is_ok() {
        finish_result?;
    }
    result.map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use std::{fs, io::Write};

    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn prepares_fixture_project_and_rejects_a_changed_source() {
        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars.mp4");
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source copy.mp4");
        fs::copy(fixture, &source).unwrap();
        let source = canonical_source(&source).unwrap();
        let metadata = asset::inspect(&source).unwrap();
        let source_fingerprint = fingerprint(&source).unwrap();
        let project_path = directory.path().join("fixture project.videoedit");
        let record = MediaRecord {
            path: source.clone(),
            descriptor: MediaDescriptor::new("fixture-media".into(), &source, metadata.clone()),
            fingerprint: source_fingerprint,
            project_path: None,
        };
        let clips = vec![ClipInput {
            id: "custom".into(),
            source_start_us: 0,
            source_end_us: metadata.duration_us,
            speed: 1.25,
        }];
        write_project_for_record(&record, clips.clone(), None, &project_path).unwrap();

        let prepared = prepare_project(&project_path).unwrap();
        assert_eq!(prepared.source_path, source);
        assert_eq!(prepared.loaded.clips, clips);
        assert_eq!(prepared.loaded.media.duration_us, metadata.duration_us);

        write_project_for_record(&record, vec![], None, &project_path).unwrap();
        assert!(
            prepare_project(&project_path)
                .unwrap()
                .loaded
                .clips
                .is_empty()
        );
        let last_valid_project = fs::read(&project_path).unwrap();

        fs::OpenOptions::new()
            .append(true)
            .open(&source)
            .unwrap()
            .write_all(b"changed")
            .unwrap();
        assert!(matches!(
            prepare_project(&project_path),
            Err(MediaError::SourceChanged)
        ));
        assert!(matches!(
            write_project_for_record(&record, vec![], None, &project_path),
            Err(MediaError::SourceChanged)
        ));
        assert_eq!(fs::read(&project_path).unwrap(), last_valid_project);
    }
}
