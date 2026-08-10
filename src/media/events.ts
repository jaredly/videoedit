import type { ExportProgress } from "../domain/types";

export const EXPORT_PROGRESS_EVENT = "export-progress";
export const PREVIEW_PROGRESS_EVENT = "preview-progress";

export type ProgressListener = (progress: ExportProgress) => void;
