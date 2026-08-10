use super::error::MediaError;

pub fn run<T, F>(operation: F) -> Result<T, MediaError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, MediaError> + Send + 'static,
{
    std::thread::Builder::new()
        .name("videoedit-media".into())
        .spawn(operation)
        .map_err(|source| MediaError::Io {
            action: "start native media worker",
            path: "videoedit-media".into(),
            source,
        })?
        .join()
        .map_err(|_| MediaError::Native("native media worker panicked".into()))?
}
