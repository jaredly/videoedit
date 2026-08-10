import { formatSpeed } from "./speed";
import { clipOutputDurationUs, type MappedTime } from "./time";
import type {
  AnnotationFontOption,
  AnnotationPosition,
  AnnotationSettings,
  Clip,
} from "./types";

export const ANNOTATION_POSITIONS: readonly AnnotationPosition[] = [
  "top-left",
  "top-center",
  "top-right",
  "left-center",
  "center",
  "right-center",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

export const MIN_ANNOTATION_FONT_SIZE_PX = 8;
export const MAX_ANNOTATION_FONT_SIZE_PX = 512;
export const MAX_ANNOTATION_FONT_FAMILY_LENGTH = 160;

export type AnnotationCue = {
  outputTimeUs: number;
  label: string;
};

export type AnnotationLayout = {
  alignItems: "start" | "center" | "end";
  justifyItems: "start" | "center" | "end";
  textAlign: "left" | "center" | "right";
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
};

export function defaultAnnotationSettings(
  mediaWidth: number,
  mediaHeight: number,
  fontFamily = "Helvetica",
): AnnotationSettings {
  const shortEdge = Math.max(1, Math.min(mediaWidth, mediaHeight));
  return {
    fontFamily,
    fontSizePx: Math.max(16, Math.min(MAX_ANNOTATION_FONT_SIZE_PX, Math.round(shortEdge / 18))),
    color: "#ffffff",
    bold: true,
    position: "bottom-right",
    marginPx: Math.max(8, Math.round(shortEdge * 0.04)),
  };
}

export function annotationSettingsError(
  settings: AnnotationSettings,
  mediaWidth?: number,
  mediaHeight?: number,
  fonts?: readonly AnnotationFontOption[],
): string | null {
  const family = settings.fontFamily.trim();
  if (!family || family.length > MAX_ANNOTATION_FONT_FAMILY_LENGTH) {
    return "Choose a valid font family.";
  }
  if (
    !Number.isSafeInteger(settings.fontSizePx) ||
    settings.fontSizePx < MIN_ANNOTATION_FONT_SIZE_PX ||
    settings.fontSizePx > MAX_ANNOTATION_FONT_SIZE_PX
  ) {
    return `Font size must be a whole number from ${MIN_ANNOTATION_FONT_SIZE_PX} to ${MAX_ANNOTATION_FONT_SIZE_PX} px.`;
  }
  if (!/^#[0-9a-f]{6}$/.test(settings.color)) return "Choose a valid six-digit color.";
  if (typeof settings.bold !== "boolean") return "Bold must be on or off.";
  if (!ANNOTATION_POSITIONS.includes(settings.position)) return "Choose a valid position.";
  if (!Number.isSafeInteger(settings.marginPx) || settings.marginPx < 0) {
    return "Margin must be a nonnegative whole number.";
  }
  if (
    mediaWidth !== undefined &&
    mediaHeight !== undefined &&
    (!Number.isFinite(mediaWidth) || !Number.isFinite(mediaHeight) || mediaWidth <= 0 || mediaHeight <= 0)
  ) {
    return "Video dimensions are invalid.";
  }
  if (
    mediaWidth !== undefined &&
    mediaHeight !== undefined &&
    settings.marginPx > Math.floor(Math.min(mediaWidth, mediaHeight) / 2)
  ) {
    return "Margin is too large for this video.";
  }
  if (fonts) {
    const option = fonts.find((font) => font.family === family);
    if (!option) return "The selected font is not installed.";
    if (settings.bold && !option.supportsBold) return "The selected font does not provide a bold face.";
  }
  return null;
}

export function canonicalizeAnnotationSettings(
  settings: AnnotationSettings,
  mediaWidth?: number,
  mediaHeight?: number,
  fonts?: readonly AnnotationFontOption[],
): { settings: AnnotationSettings | null; error: string | null } {
  const canonical = {
    ...settings,
    fontFamily: settings.fontFamily.trim(),
    color: settings.color.toLowerCase(),
  };
  const error = annotationSettingsError(canonical, mediaWidth, mediaHeight, fonts);
  return { settings: error ? null : canonical, error };
}

export function annotationSettingsEqual(
  left: AnnotationSettings | null,
  right: AnnotationSettings | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.fontFamily === right.fontFamily &&
    left.fontSizePx === right.fontSizePx &&
    left.color === right.color &&
    left.bold === right.bold &&
    left.position === right.position &&
    left.marginPx === right.marginPx;
}

export function formatRetainedTime(timeUs: number): string {
  const totalSeconds = Math.max(0, Math.floor(timeUs / 1_000_000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const body = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${body}` : body;
}

export function annotationLabel(mapped: Pick<MappedTime, "clip" | "retainedTimeUs">): string {
  return `${formatSpeed(mapped.clip.speed)}x | ${formatRetainedTime(mapped.retainedTimeUs)}`;
}

function appendCue(cues: AnnotationCue[], cue: AnnotationCue): void {
  const previous = cues.at(-1);
  if (previous?.outputTimeUs === cue.outputTimeUs) {
    cues[cues.length - 1] = cue;
  } else {
    cues.push(cue);
  }
}

export function buildAnnotationCues(clips: readonly Clip[]): AnnotationCue[] {
  const cues: AnnotationCue[] = [];
  let outputCursor = 0;
  let retainedCursor = 0;
  for (const clip of clips) {
    appendCue(cues, {
      outputTimeUs: outputCursor,
      label: `${formatSpeed(clip.speed)}x | ${formatRetainedTime(retainedCursor)}`,
    });
    const retainedEnd = retainedCursor + clip.sourceEndUs - clip.sourceStartUs;
    for (
      let boundaryUs = (Math.floor(retainedCursor / 1_000_000) + 1) * 1_000_000;
      boundaryUs < retainedEnd;
      boundaryUs += 1_000_000
    ) {
      appendCue(cues, {
        outputTimeUs: outputCursor + Math.round((boundaryUs - retainedCursor) / clip.speed),
        label: `${formatSpeed(clip.speed)}x | ${formatRetainedTime(boundaryUs)}`,
      });
    }
    outputCursor += clipOutputDurationUs(clip);
    retainedCursor = retainedEnd;
  }
  return cues;
}

export function annotationLayout(
  position: AnnotationPosition,
  scaledMargin: number,
): AnnotationLayout {
  const vertical = position.startsWith("top")
    ? "top"
    : position.startsWith("bottom")
      ? "bottom"
      : "center";
  const horizontal = position.includes("left")
    ? "left"
    : position.includes("right")
      ? "right"
      : "center";
  return {
    alignItems: vertical === "top" ? "start" : vertical === "bottom" ? "end" : "center",
    justifyItems: horizontal === "left" ? "start" : horizontal === "right" ? "end" : "center",
    textAlign: horizontal === "left" ? "left" : horizontal === "right" ? "right" : "center",
    paddingTop: vertical === "top" ? scaledMargin : 0,
    paddingRight: horizontal === "right" ? scaledMargin : 0,
    paddingBottom: vertical === "bottom" ? scaledMargin : 0,
    paddingLeft: horizontal === "left" ? scaledMargin : 0,
  };
}
