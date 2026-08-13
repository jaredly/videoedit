export type Speed = number;

export type Clip = {
  id: string;
  sourceStartUs: number;
  sourceEndUs: number;
  speed: Speed;
};

export type AnnotationPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "left-center"
  | "center"
  | "right-center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type AnnotationSettings = {
  fontFamily: string;
  fontSizePx: number;
  color: string;
  bold: boolean;
  position: AnnotationPosition;
  marginPx: number;
};

export type AnnotationFontOption = {
  family: string;
  supportsBold: boolean;
};

export type EditState = {
  sourceDurationUs: number;
  clips: Clip[];
  annotation: AnnotationSettings | null;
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
  annotation: AnnotationSettings | null;
};

export type ExportCadence = "preserve" | "max-60";

export type ExportSettings = {
  profileId: string;
  cadence: ExportCadence;
};

export type ExportProfile = {
  id: string;
  backendId: string;
  label: string;
  extension: string;
  containerLabel: string;
  videoLabel: string;
  audioLabel: string;
  supportsPlaybackIntent: boolean;
  supportedCadences: ExportCadence[];
};

export type ExportProfileCatalog = {
  profiles: ExportProfile[];
  recommendedSettings: ExportSettings;
};

export type ExportStatus = "exporting" | "cancelled" | "failed" | "completed";
export type ExportPhase = "closed" | "loading" | "configure" | "choosing-destination" | ExportStatus;

export type ExportProgress = {
  exportId: string;
  progress: number;
  status: ExportStatus;
  destination?: string;
  error?: string;
};

export type AppError = {
  code: string;
  message: string;
};
