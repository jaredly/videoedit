import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type {
  AnnotationFontOption,
  AnnotationSettings,
  Clip,
  ExportProgress,
  LoadedProject,
  MediaDescriptor,
  ProjectInfo,
} from "../domain/types";
import { EXPORT_PROGRESS_EVENT, PREVIEW_PROGRESS_EVENT } from "./events";
import { sendExportCompleteNotification } from "./notifications";

export type PreviewPreparation = {
  exportId: string | null;
  previewPath: string | null;
};

export type ExportStarted = { exportId: string };

export interface MediaClient {
  openMedia(): Promise<MediaDescriptor | null>;
  openProject(): Promise<LoadedProject | null>;
  saveProject(
    mediaId: string,
    clips: Clip[],
    annotation: AnnotationSettings | null,
  ): Promise<ProjectInfo | null>;
  listAnnotationFonts(): Promise<AnnotationFontOption[]>;
  preparePreview(mediaId: string): Promise<PreviewPreparation>;
  chooseExportPath(mediaId: string): Promise<string | null>;
  startExport(
    mediaId: string,
    clips: Clip[],
    annotation: AnnotationSettings | null,
    destination: string,
  ): Promise<ExportStarted>;
  cancelExport(exportId: string): Promise<void>;
  notifyExportComplete(destination: string): Promise<void>;
  onExportProgress(listener: (event: ExportProgress) => void): Promise<() => void>;
  onPreviewProgress(listener: (event: ExportProgress) => void): Promise<() => void>;
  reveal(path: string): Promise<void>;
  previewUrl(path: string): string;
}

function requireTauri(): void {
  if (!isTauri()) throw new Error("VideoEdit media commands require the macOS desktop app.");
}

let nativeAnnotationFonts: Promise<AnnotationFontOption[]> | null = null;

export const FALLBACK_ANNOTATION_FONTS: AnnotationFontOption[] = [
  { family: "Helvetica", supportsBold: true },
  { family: "Menlo", supportsBold: true },
  { family: "Georgia", supportsBold: true },
];

export const nativeMediaClient: MediaClient = {
  async openMedia() {
    requireTauri();
    return invoke<MediaDescriptor | null>("open_media");
  },
  async openProject() {
    requireTauri();
    return invoke<LoadedProject | null>("open_project");
  },
  async saveProject(mediaId, clips, annotation) {
    requireTauri();
    return invoke<ProjectInfo | null>("save_project", { mediaId, clips, annotation });
  },
  async listAnnotationFonts() {
    requireTauri();
    nativeAnnotationFonts ??= invoke<AnnotationFontOption[]>("list_annotation_fonts")
      .catch((error) => {
        nativeAnnotationFonts = null;
        throw error;
      });
    return nativeAnnotationFonts;
  },
  async preparePreview(mediaId) {
    requireTauri();
    return invoke<PreviewPreparation>("prepare_preview", { mediaId });
  },
  async chooseExportPath(mediaId) {
    requireTauri();
    return invoke<string | null>("choose_export_path", { mediaId });
  },
  async startExport(mediaId, clips, annotation, destination) {
    requireTauri();
    return invoke<ExportStarted>("start_export", { mediaId, clips, annotation, destination });
  },
  async cancelExport(exportId) {
    requireTauri();
    return invoke("cancel_export", { exportId });
  },
  async notifyExportComplete(destination) {
    requireTauri();
    await sendExportCompleteNotification(destination);
  },
  async onExportProgress(listener) {
    if (!isTauri()) return () => undefined;
    return listen<ExportProgress>(EXPORT_PROGRESS_EVENT, (event) => listener(event.payload));
  },
  async onPreviewProgress(listener) {
    if (!isTauri()) return () => undefined;
    return listen<ExportProgress>(PREVIEW_PROGRESS_EVENT, (event) => listener(event.payload));
  },
  async reveal(path) {
    requireTauri();
    await revealItemInDir(path);
  },
  previewUrl(path) {
    return isTauri() ? convertFileSrc(path) : path;
  },
};

export function mediaClientForEnvironment(): MediaClient {
  if (isTauri() || !new URLSearchParams(window.location.search).has("demo")) return nativeMediaClient;
  const exportListeners = new Set<(event: ExportProgress) => void>();
  let mediaSequence = 0;
  let savedProject: {
    project: ProjectInfo;
    clips: Clip[];
    annotation: AnnotationSettings | null;
  } | null = null;
  const demoMedia = (): MediaDescriptor => ({
    mediaId: `demo-media-${++mediaSequence}`,
    name: "color-bars.mp4",
    previewPath: "/src-tauri/tests/fixtures/color-bars.mp4",
    durationUs: 4_000_000,
    width: 320,
    height: 180,
    hasAudio: false,
  });
  return {
    async openMedia() {
      return demoMedia();
    },
    async openProject() {
      if (!savedProject) return null;
      return {
        media: demoMedia(),
        project: savedProject.project,
        clips: savedProject.clips.map((clip) => ({ ...clip })),
        annotation: savedProject.annotation ? { ...savedProject.annotation } : null,
      };
    },
    async saveProject(_mediaId, clips, annotation) {
      const project = { name: "color-bars.videoedit", path: "/tmp/color-bars.videoedit" };
      savedProject = {
        project,
        clips: clips.map((clip) => ({ ...clip })),
        annotation: annotation ? { ...annotation } : null,
      };
      return project;
    },
    async listAnnotationFonts() {
      return FALLBACK_ANNOTATION_FONTS.map((font) => ({ ...font }));
    },
    async preparePreview() {
      return { exportId: null, previewPath: "/src-tauri/tests/fixtures/color-bars.mp4?proxy=1" };
    },
    async chooseExportPath() {
      return "/tmp/color-bars-edited.mp4";
    },
    async startExport() {
      const exportId = "demo-export";
      for (const { progress, delayMs } of [
        { progress: 0.18, delayMs: 200 },
        { progress: 0.52, delayMs: 2_400 },
        { progress: 0.84, delayMs: 4_400 },
        { progress: 1, delayMs: 5_200 },
      ]) {
        window.setTimeout(() => {
          const completed = progress === 1;
          exportListeners.forEach((listener) => listener({
            exportId,
            progress,
            status: completed ? "completed" : "exporting",
            destination: completed ? "/tmp/color-bars-edited.mp4" : undefined,
          }));
        }, delayMs);
      }
      return { exportId };
    },
    async cancelExport(exportId) {
      exportListeners.forEach((listener) => listener({ exportId, progress: 0, status: "cancelled" }));
    },
    async notifyExportComplete() {},
    async onExportProgress(listener) {
      exportListeners.add(listener);
      return () => exportListeners.delete(listener);
    },
    async onPreviewProgress() {
      return () => undefined;
    },
    async reveal() {},
    previewUrl(path) {
      return path;
    },
  };
}

export const defaultMediaClient = mediaClientForEnvironment();
