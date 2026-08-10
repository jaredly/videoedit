export type Speed = number;

export type Clip = {
  id: string;
  sourceStartUs: number;
  sourceEndUs: number;
  speed: Speed;
};

export type EditState = {
  sourceDurationUs: number;
  clips: Clip[];
  selectedClipId: string | null;
};

export type MediaDescriptor = {
  mediaId: string;
  name: string;
  previewPath: string;
  durationUs: number;
  width: number;
  height: number;
  hasAudio: boolean;
};

export type ProjectInfo = {
  name: string;
  path: string;
};

export type LoadedProject = {
  media: MediaDescriptor;
  project: ProjectInfo;
  clips: Clip[];
};

export type ExportStatus = "idle" | "exporting" | "cancelled" | "failed" | "completed";

export type ExportProgress = {
  exportId: string;
  progress: number;
  status: Exclude<ExportStatus, "idle">;
  destination?: string;
  error?: string;
};

export type AppError = {
  code: string;
  message: string;
};
