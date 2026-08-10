import type { Clip } from "./types";

export type MappedTime = {
  clip: Clip;
  clipIndex: number;
  outputTimeUs: number;
  sourceTimeUs: number;
  retainedTimeUs: number;
};

export function clipOutputDurationUs(clip: Clip): number {
  return Math.round((clip.sourceEndUs - clip.sourceStartUs) / clip.speed);
}

export function outputDurationUs(clips: Clip[]): number {
  return clips.reduce((duration, clip) => duration + clipOutputDurationUs(clip), 0);
}

export function retainedSourceDurationUs(clips: Clip[]): number {
  return clips.reduce((duration, clip) => duration + clip.sourceEndUs - clip.sourceStartUs, 0);
}

export function outputToSource(clips: Clip[], requestedOutputUs: number): MappedTime | null {
  if (clips.length === 0 || !Number.isFinite(requestedOutputUs)) return null;
  const total = outputDurationUs(clips);
  const outputTimeUs = Math.max(0, Math.min(Math.round(requestedOutputUs), total));
  let cursor = 0;
  let retainedCursor = 0;
  for (let index = 0; index < clips.length; index += 1) {
    const clip = clips[index];
    const duration = clipOutputDurationUs(clip);
    const end = cursor + duration;
    if (outputTimeUs < end || index === clips.length - 1) {
      const within = Math.min(outputTimeUs - cursor, duration);
      const mappedSourceUs = Math.round(clip.sourceStartUs + within * clip.speed);
      const sourceTimeUs = Math.max(clip.sourceStartUs, Math.min(clip.sourceEndUs, mappedSourceUs));
      return {
        clip,
        clipIndex: index,
        outputTimeUs,
        sourceTimeUs,
        retainedTimeUs: retainedCursor + sourceTimeUs - clip.sourceStartUs,
      };
    }
    cursor = end;
    retainedCursor += clip.sourceEndUs - clip.sourceStartUs;
  }
  return null;
}

export function sourceToOutput(clips: Clip[], sourceTimeUs: number): MappedTime | null {
  if (!Number.isFinite(sourceTimeUs)) return null;
  let cursor = 0;
  let retainedCursor = 0;
  for (let index = 0; index < clips.length; index += 1) {
    const clip = clips[index];
    const isLastEnd = index === clips.length - 1 && sourceTimeUs === clip.sourceEndUs;
    if (sourceTimeUs >= clip.sourceStartUs && (sourceTimeUs < clip.sourceEndUs || isLastEnd)) {
      const outputTimeUs = cursor + Math.round((sourceTimeUs - clip.sourceStartUs) / clip.speed);
      const roundedSourceTimeUs = Math.round(sourceTimeUs);
      return {
        clip,
        clipIndex: index,
        outputTimeUs,
        sourceTimeUs: roundedSourceTimeUs,
        retainedTimeUs: retainedCursor + roundedSourceTimeUs - clip.sourceStartUs,
      };
    }
    cursor += clipOutputDurationUs(clip);
    retainedCursor += clip.sourceEndUs - clip.sourceStartUs;
  }
  return null;
}

export function formatTime(timeUs: number): string {
  const totalSeconds = Math.max(0, Math.floor(timeUs / 1_000_000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const body = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${body}` : body;
}
