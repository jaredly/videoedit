import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type {
  AnnotationFontOption,
  AnnotationSettings,
  Clip,
  ExportProgress,
  ExportProfileCatalog,
  ExportSettings,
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
  listExportProfiles(mediaId: string): Promise<ExportProfileCatalog>;
  chooseExportPath(mediaId: string, settings: ExportSettings): Promise<string | null>;
  startExport(
    mediaId: string,
    clips: Clip[],
    annotation: AnnotationSettings | null,
    destination: string,
    settings: ExportSettings,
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
  async listExportProfiles(mediaId) {
    requireTauri();
    return invoke<ExportProfileCatalog>("list_export_profiles", { mediaId });
  },
  async chooseExportPath(mediaId, settings) {
    requireTauri();
    return invoke<string | null>("choose_export_path", { mediaId, settings });
  },
  async startExport(mediaId, clips, annotation, destination, settings) {
    requireTauri();
    return invoke<ExportStarted>("start_export", { mediaId, clips, annotation, destination, settings });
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
  const profiles: ExportProfileCatalog = {
    profiles: [
      ["avfoundation.h264-mp4", "H.264 - MP4", "mp4", "MP4", "H.264", "AAC", false],
      ["avfoundation.h264-mov", "H.264 - QuickTime", "mov", "QuickTime MOV", "H.264", "AAC", true],
      ["avfoundation.hevc-mp4", "HEVC - MP4", "mp4", "MP4", "HEVC", "AAC", false],
      ["avfoundation.hevc-mov", "HEVC - QuickTime", "mov", "QuickTime MOV", "HEVC", "AAC", true],
      ["avfoundation.prores422-mov", "Apple ProRes 422 - QuickTime", "mov", "QuickTime MOV", "Apple ProRes 422", "Linear PCM", true],
    ].map(([id, label, extension, containerLabel, videoLabel, audioLabel, supportsPlaybackIntent]) => ({
      id: id as string,
      backendId: "avfoundation",
      label: label as string,
      extension: extension as string,
      containerLabel: containerLabel as string,
      videoLabel: videoLabel as string,
      audioLabel: audioLabel as string,
      supportsPlaybackIntent: supportsPlaybackIntent as boolean,
      supportedCadences: ["preserve", "max-60"],
    })),
    recommendedSettings: { profileId: "avfoundation.h264-mov", cadence: "max-60" },
  };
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
    async listExportProfiles() {
      return profiles;
    },
    async chooseExportPath(_mediaId, settings) {
      const profile = profiles.profiles.find(({ id }) => id === settings.profileId)!;
      return `/tmp/color-bars-edited.${profile.extension}`;
    },
    async startExport(_mediaId, _clips, _annotation, destination) {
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
            destination: completed ? destination : undefined,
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
