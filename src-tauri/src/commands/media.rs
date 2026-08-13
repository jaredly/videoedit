use std::{fs, path::PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

use crate::media::{
    annotation, asset,
    error::{CommandError, MediaError},
    executor,
    export::{
        ExportOutcome, export_media_with_settings, export_profile_catalog, preview_settings,
        profile_extension,
    },
    model::{
        AnnotationInput, ClipInput, ExportProfileCatalog, ExportProgress, ExportSettings,
        ExportStarted, MediaDescriptor, PreviewPreparation,
    },
    paths::{canonical_source, fingerprint, validate_destination},
    registry::AppState,
    validate::validate_clips,
};

#[tauri::command]
pub fn list_annotation_fonts()
-> Result<Vec<crate::media::model::AnnotationFontOption>, CommandError> {
    annotation::list_fonts().map_err(Into::into)
}

#[tauri::command]
pub fn list_export_profiles(
    media_id: String,
    state: State<'_, AppState>,
) -> Result<ExportProfileCatalog, CommandError> {
    state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .media(&media_id)?;
    Ok(export_profile_catalog())
}

#[tauri::command]
pub async fn open_media(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<MediaDescriptor>, CommandError> {
    let selected = app
        .dialog()
        .file()
        .add_filter("Video", &["mp4", "mov"])
        .set_title("Open video")
        .blocking_pick_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|error| MediaError::InvalidInput(error.to_string()))?;
    let path = canonical_source(&selected)?;
    let worker_path = path.clone();
    let metadata = executor::run(move || asset::inspect(&worker_path))?;
    let source_fingerprint = fingerprint(&path)?;
    let media_id = Uuid::new_v4().to_string();
    let descriptor = MediaDescriptor::new(media_id, &path, metadata);
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| {
            MediaError::Native(format!("could not authorize the preview file: {error}"))
        })?;
    state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .register_media(path, descriptor.clone(), source_fingerprint, None);
    Ok(Some(descriptor))
}

#[tauri::command]
pub async fn prepare_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
) -> Result<PreviewPreparation, CommandError> {
    let mut registry = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?;
    let record = registry.media(&media_id)?;
    if fingerprint(&record.path)? != record.fingerprint {
        return Err(MediaError::SourceChanged.into());
    }

    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| {
            MediaError::Native(format!("could not locate the preview cache: {error}"))
        })?
        .join("previews");
    fs::create_dir_all(&cache_dir).map_err(|source| MediaError::Io {
        action: "create preview cache",
        path: cache_dir.clone(),
        source,
    })?;
    let mut hasher = Sha256::new();
    hasher.update(record.path.to_string_lossy().as_bytes());
    hasher.update(record.fingerprint.size.to_le_bytes());
    hasher.update(record.fingerprint.modified_ns.to_le_bytes());
    hasher.update(b"highest-quality-h264-aac-v1");
    let destination = cache_dir.join(format!("{:x}.mp4", hasher.finalize()));
    if destination
        .metadata()
        .is_ok_and(|metadata| metadata.len() > 0)
    {
        app.asset_protocol_scope()
            .allow_file(&destination)
            .map_err(|error| {
                MediaError::Native(format!("could not authorize the preview: {error}"))
            })?;
        return Ok(PreviewPreparation {
            export_id: None,
            preview_path: Some(destination),
        });
    }

    let (export_id, cancel) = registry.start_export(&media_id)?;
    drop(registry);
    let started_id = export_id.clone();
    let worker_id = export_id.clone();
    let cleanup_id = export_id.clone();
    let worker_app = app.clone();
    let worker_spawn_path = record.path.clone();
    let spawn_result = std::thread::Builder::new()
        .name("videoedit-preview".into())
        .spawn(move || {
            let clips = [ClipInput {
                id: "preview".into(),
                source_start_us: 0,
                source_end_us: record.descriptor.duration_us,
                speed: 1.0,
            }];
            let progress_app = worker_app.clone();
            let progress_id = worker_id.clone();
            let result = export_media_with_settings(
                &record.path,
                &clips,
                None,
                &destination,
                &preview_settings(),
                &worker_id,
                cancel,
                move |progress| {
                    let _ = progress_app.emit(
                        "preview-progress",
                        ExportProgress {
                            export_id: progress_id.clone(),
                            progress,
                            status: "exporting",
                            destination: None,
                            error: None,
                        },
                    );
                },
            );
            let terminal = match result {
                Ok(ExportOutcome::Completed) => {
                    let _ = worker_app.asset_protocol_scope().allow_file(&destination);
                    ExportProgress {
                        export_id: worker_id.clone(),
                        progress: 1.0,
                        status: "completed",
                        destination: Some(destination),
                        error: None,
                    }
                }
                Ok(ExportOutcome::Cancelled) => ExportProgress {
                    export_id: worker_id.clone(),
                    progress: 0.0,
                    status: "cancelled",
                    destination: None,
                    error: None,
                },
                Err(error) => ExportProgress {
                    export_id: worker_id.clone(),
                    progress: 0.0,
                    status: "failed",
                    destination: None,
                    error: Some(error.to_string()),
                },
            };
            let _ = worker_app.emit("preview-progress", terminal);
            if let Ok(mut registry) = worker_app.state::<AppState>().registry.lock() {
                registry.finish_export(&worker_id);
            }
        });
    if let Err(source) = spawn_result {
        if let Ok(mut registry) = app.state::<AppState>().registry.lock() {
            registry.finish_export(&cleanup_id);
        }
        return Err(MediaError::Io {
            action: "start preview worker",
            path: worker_spawn_path,
            source,
        }
        .into());
    }

    Ok(PreviewPreparation {
        export_id: Some(started_id),
        preview_path: None,
    })
}

#[tauri::command]
pub async fn choose_export_path(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
    settings: ExportSettings,
) -> Result<Option<PathBuf>, CommandError> {
    let extension = profile_extension(&settings)?;
    let record = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .media(&media_id)?;
    let profile_suffix = settings
        .profile_id
        .strip_prefix("avfoundation.")
        .unwrap_or(&settings.profile_id);
    let cadence_suffix = match settings.cadence {
        crate::media::model::ExportCadence::Preserve => "preserve",
        crate::media::model::ExportCadence::Max60 => "max-60",
    };
    let suggested = format!(
        "{}-{profile_suffix}-{cadence_suffix}.{extension}",
        record
            .path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("video")
    );
    let selected = app
        .dialog()
        .file()
        .add_filter("Video", &[extension])
        .set_file_name(suggested)
        .set_title("Export video")
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|error| MediaError::InvalidInput(error.to_string()))?;
    let destination = validate_destination(&record.path, &selected, extension)?;
    state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?
        .authorize_export_path(media_id, destination.clone(), settings);
    Ok(Some(destination))
}

#[tauri::command]
pub async fn start_export(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
    clips: Vec<ClipInput>,
    annotation: Option<AnnotationInput>,
    destination: PathBuf,
    settings: ExportSettings,
) -> Result<ExportStarted, CommandError> {
    let extension = profile_extension(&settings)?;
    let mut registry = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?;
    let record = registry.media(&media_id)?;
    let destination = validate_destination(&record.path, &destination, extension)?;
    if !registry.consume_export_path(&media_id, &destination, &settings) {
        return Err(
            MediaError::InvalidInput("choose the export path from the save dialog".into()).into(),
        );
    }
    if fingerprint(&record.path)? != record.fingerprint {
        return Err(MediaError::SourceChanged.into());
    }
    validate_clips(&clips, record.descriptor.duration_us)?;
    if let Some(settings) = &annotation {
        annotation::validate_annotation(
            settings,
            record.descriptor.width,
            record.descriptor.height,
        )?;
        #[cfg(target_os = "macos")]
        annotation::resolve_font(settings)?;
        #[cfg(not(target_os = "macos"))]
        return Err(MediaError::UnsupportedPlatform.into());
        annotation::build_annotation_cues(&clips)?;
    }
    let (export_id, cancel) = registry.start_export(&media_id)?;
    drop(registry);

    let started = ExportStarted {
        export_id: export_id.clone(),
    };
    let worker_id = export_id.clone();
    let cleanup_id = export_id.clone();
    let worker_app = app.clone();
    let worker_spawn_path = record.path.clone();
    let spawn_result = std::thread::Builder::new()
        .name("videoedit-export".into())
        .spawn(move || {
            let progress_app = worker_app.clone();
            let progress_id = worker_id.clone();
            let result = export_media_with_settings(
                &record.path,
                &clips,
                annotation.as_ref(),
                &destination,
                &settings,
                &worker_id,
                cancel.clone(),
                move |progress| {
                    let _ = progress_app.emit(
                        "export-progress",
                        ExportProgress {
                            export_id: progress_id.clone(),
                            progress,
                            status: "exporting",
                            destination: None,
                            error: None,
                        },
                    );
                },
            );
            let terminal = match result {
                Ok(ExportOutcome::Completed) => ExportProgress {
                    export_id: worker_id.clone(),
                    progress: 1.0,
                    status: "completed",
                    destination: Some(destination),
                    error: None,
                },
                Ok(ExportOutcome::Cancelled) => ExportProgress {
                    export_id: worker_id.clone(),
                    progress: 0.0,
                    status: "cancelled",
                    destination: None,
                    error: None,
                },
                Err(error) => ExportProgress {
                    export_id: worker_id.clone(),
                    progress: 0.0,
                    status: "failed",
                    destination: None,
                    error: Some(error.to_string()),
                },
            };
            let _ = worker_app.emit("export-progress", terminal);
            if let Ok(mut registry) = worker_app.state::<AppState>().registry.lock() {
                registry.finish_export(&worker_id);
            }
        });
    if let Err(source) = spawn_result {
        if let Ok(mut registry) = app.state::<AppState>().registry.lock() {
            registry.finish_export(&cleanup_id);
        }
        return Err(MediaError::Io {
            action: "start export worker",
            path: worker_spawn_path,
            source,
        }
        .into());
    }
    Ok(started)
}

#[tauri::command]
pub fn cancel_export(state: State<'_, AppState>, export_id: String) -> Result<(), CommandError> {
    let registry = state
        .registry
        .lock()
        .map_err(|_| MediaError::Native("media registry lock was poisoned".into()))?;
    match registry.cancel_export(&export_id) {
        Ok(()) | Err(MediaError::UnknownExport) => Ok(()),
        Err(error) => Err(error.into()),
    }
}
