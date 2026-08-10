use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use uuid::Uuid;

use super::{
    error::MediaError,
    model::MediaDescriptor,
    paths::{SourceFingerprint, fingerprint},
};

#[derive(Clone)]
pub struct MediaRecord {
    pub path: PathBuf,
    pub descriptor: MediaDescriptor,
    pub fingerprint: SourceFingerprint,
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
}

impl Registry {
    pub fn register_media(
        &mut self,
        path: PathBuf,
        descriptor: MediaDescriptor,
    ) -> Result<(), MediaError> {
        let source_fingerprint = fingerprint(&path)?;
        self.media.insert(
            descriptor.media_id.clone(),
            MediaRecord {
                path,
                descriptor,
                fingerprint: source_fingerprint,
            },
        );
        Ok(())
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
