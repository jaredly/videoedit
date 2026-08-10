use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use uuid::Uuid;

use super::{error::MediaError, model::MediaDescriptor, paths::SourceFingerprint};

#[derive(Clone)]
pub struct MediaRecord {
    pub path: PathBuf,
    pub descriptor: MediaDescriptor,
    pub fingerprint: SourceFingerprint,
    pub project_path: Option<PathBuf>,
}

#[derive(Clone)]
struct ExportRecord {
    media_id: String,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Registry {
    media: HashMap<String, MediaRecord>,
    export_paths: HashSet<PathBuf>,
    exports: HashMap<String, ExportRecord>,
    project_saves: HashSet<String>,
}

impl Registry {
    pub fn register_media(
        &mut self,
        path: PathBuf,
        descriptor: MediaDescriptor,
        source_fingerprint: SourceFingerprint,
        project_path: Option<PathBuf>,
    ) {
        self.media.insert(
            descriptor.media_id.clone(),
            MediaRecord {
                path,
                descriptor,
                fingerprint: source_fingerprint,
                project_path,
            },
        );
    }

    pub fn media(&self, media_id: &str) -> Result<MediaRecord, MediaError> {
        self.media
            .get(media_id)
            .cloned()
            .ok_or(MediaError::StaleMedia)
    }

    pub fn authorize_export_path(&mut self, path: PathBuf) {
        self.export_paths.insert(path);
    }

    pub fn consume_export_path(&mut self, path: &PathBuf) -> bool {
        self.export_paths.remove(path)
    }

    pub fn start_project_save(&mut self, media_id: &str) -> Result<MediaRecord, MediaError> {
        let record = self.media(media_id)?;
        if !self.project_saves.insert(media_id.into()) {
            return Err(MediaError::ProjectSaveConflict);
        }
        Ok(record)
    }

    pub fn finish_project_save(
        &mut self,
        media_id: &str,
        project_path: Option<PathBuf>,
    ) -> Result<(), MediaError> {
        self.project_saves.remove(media_id);
        if let Some(project_path) = project_path {
            let record = self.media.get_mut(media_id).ok_or(MediaError::StaleMedia)?;
            record.project_path = Some(project_path);
        }
        Ok(())
    }

    pub fn start_export(
        &mut self,
        media_id: &str,
    ) -> Result<(String, Arc<AtomicBool>), MediaError> {
        if self.exports.values().any(|job| job.media_id == media_id) {
            return Err(MediaError::ExportConflict);
        }
        let export_id = Uuid::new_v4().to_string();
        let cancel = Arc::new(AtomicBool::new(false));
        self.exports.insert(
            export_id.clone(),
            ExportRecord {
                media_id: media_id.into(),
                cancel: cancel.clone(),
            },
        );
        Ok((export_id, cancel))
    }

    pub fn cancel_export(&self, export_id: &str) -> Result<(), MediaError> {
        let job = self
            .exports
            .get(export_id)
            .ok_or(MediaError::UnknownExport)?;
        job.cancel.store(true, Ordering::Release);
        Ok(())
    }

    pub fn finish_export(&mut self, export_id: &str) {
        self.exports.remove(export_id);
    }

    pub fn cancel_all(&self) {
        for job in self.exports.values() {
            job.cancel.store(true, Ordering::Release);
        }
    }

    pub fn has_active_exports(&self) -> bool {
        !self.exports.is_empty()
    }
}

#[derive(Default)]
pub struct AppState {
    pub registry: Mutex<Registry>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn descriptor(media_id: &str) -> MediaDescriptor {
        MediaDescriptor {
            media_id: media_id.into(),
            name: "source.mov".into(),
            preview_path: "/tmp/source.mov".into(),
            duration_us: 1_000_000,
            width: 320,
            height: 180,
            has_audio: false,
        }
    }

    #[test]
    fn tracks_project_paths_and_cleans_up_save_guards() {
        let mut registry = Registry::default();
        registry.register_media(
            PathBuf::from("/tmp/source.mov"),
            descriptor("media"),
            SourceFingerprint {
                size: 10,
                modified_ns: 20,
            },
            None,
        );
        assert_eq!(registry.media("media").unwrap().project_path, None);
        assert!(registry.start_project_save("media").is_ok());
        assert!(matches!(
            registry.start_project_save("media"),
            Err(MediaError::ProjectSaveConflict)
        ));

        let project = PathBuf::from("/tmp/session.videoedit");
        registry
            .finish_project_save("media", Some(project.clone()))
            .unwrap();
        assert_eq!(registry.media("media").unwrap().project_path, Some(project));
        assert!(registry.start_project_save("media").is_ok());
        registry.finish_project_save("media", None).unwrap();
        assert!(registry.start_project_save("media").is_ok());
    }
}
