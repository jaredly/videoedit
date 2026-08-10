import { annotationSettingsEqual, annotationSettingsError } from "./annotation";
import type { AnnotationSettings, Clip, EditState, Speed } from "./types";
import { canonicalizeSpeed, isValidSpeed } from "./speed";

export const MIN_CLIP_DURATION_US = 10_000;

type IdFactory = () => string;

const defaultIdFactory: IdFactory = () => crypto.randomUUID();

export function createInitialState(
  sourceDurationUs: number,
  idFactory: IdFactory = defaultIdFactory,
): EditState {
  if (!Number.isSafeInteger(sourceDurationUs) || sourceDurationUs < MIN_CLIP_DURATION_US) {
    throw new Error("Source duration is too short or invalid.");
  }
  const id = idFactory();
  return {
    sourceDurationUs,
    clips: [{ id, sourceStartUs: 0, sourceEndUs: sourceDurationUs, speed: 1 }],
    annotation: null,
    selectedClipId: id,
  };
}

export function createRestoredState(
  sourceDurationUs: number,
  clips: Clip[],
  annotation: AnnotationSettings | null = null,
): EditState {
  const restored: EditState = {
    sourceDurationUs,
    clips: clips.map((clip) => ({ ...clip })),
    annotation: annotation ? { ...annotation } : null,
    selectedClipId: clips[0]?.id ?? null,
  };
  const errors = validateEditState(restored);
  if (errors.length > 0) throw new Error(`The project edit state is invalid: ${errors.join(" ")}`);
  return restored;
}

export function persistentEditSnapshot(
  clips: Clip[],
  annotation: AnnotationSettings | null,
): string {
  return JSON.stringify({
    clips: clips.map(({ id, sourceStartUs, sourceEndUs, speed }) => ({
      id,
      sourceStartUs,
      sourceEndUs,
      speed,
    })),
    annotation,
  });
}

export function validateEditState(state: EditState): string[] {
  const errors: string[] = [];
  if (!Number.isSafeInteger(state.sourceDurationUs) || state.sourceDurationUs <= 0) {
    errors.push("Source duration must be a positive safe integer.");
  }

  const ids = new Set<string>();
  let previousEnd = 0;
  for (const clip of state.clips) {
    if (!clip.id || ids.has(clip.id)) errors.push("Clip IDs must be unique and non-empty.");
    ids.add(clip.id);
    if (
      !Number.isSafeInteger(clip.sourceStartUs) ||
      !Number.isSafeInteger(clip.sourceEndUs) ||
      clip.sourceStartUs < 0 ||
      clip.sourceEndUs > state.sourceDurationUs ||
      clip.sourceEndUs - clip.sourceStartUs < MIN_CLIP_DURATION_US
    ) {
      errors.push(`Clip ${clip.id || "<unknown>"} has an invalid source range.`);
    }
    if (clip.sourceStartUs < previousEnd) errors.push("Clips must be ordered and non-overlapping.");
    if (!isValidSpeed(clip.speed)) {
      errors.push(`Clip ${clip.id || "<unknown>"} has an invalid speed.`);
    }
    previousEnd = clip.sourceEndUs;
  }

  if (state.selectedClipId !== null && !ids.has(state.selectedClipId)) {
    errors.push("Selected clip does not exist.");
  }
  if (state.annotation) {
    const annotationError = annotationSettingsError(state.annotation);
    if (annotationError) errors.push(annotationError);
  }
  return errors;
}

export function selectClip(state: EditState, clipId: string | null): EditState {
  if (clipId !== null && !state.clips.some((clip) => clip.id === clipId)) return state;
  return { ...state, selectedClipId: clipId };
}

export function splitClip(
  state: EditState,
  sourceTimeUs: number,
  idFactory: IdFactory = defaultIdFactory,
): EditState {
  const index = state.clips.findIndex((clip) => clip.id === state.selectedClipId);
  if (index < 0 || !Number.isSafeInteger(sourceTimeUs)) return state;
  const clip = state.clips[index];
  if (
    sourceTimeUs - clip.sourceStartUs < MIN_CLIP_DURATION_US ||
    clip.sourceEndUs - sourceTimeUs < MIN_CLIP_DURATION_US
  ) {
    return state;
  }
  const left = { ...clip, sourceEndUs: sourceTimeUs };
  const right = { ...clip, id: idFactory(), sourceStartUs: sourceTimeUs };
  const clips = state.clips.slice();
  clips.splice(index, 1, left, right);
  return { ...state, clips, selectedClipId: right.id };
}

export function deleteSelectedClip(state: EditState): EditState {
  const index = state.clips.findIndex((clip) => clip.id === state.selectedClipId);
  if (index < 0) return state;
  const clips = state.clips.filter((_, clipIndex) => clipIndex !== index);
  const selected = clips[Math.min(index, clips.length - 1)]?.id ?? null;
  return { ...state, clips, selectedClipId: selected };
}

export function setClipSpeed(state: EditState, clipId: string, speed: Speed): EditState {
  const canonicalSpeed = canonicalizeSpeed(speed);
  if (!canonicalSpeed || !state.clips.some((clip) => clip.id === clipId)) return state;
  let changed = false;
  const clips = state.clips.map((clip) => {
    if (clip.id !== clipId || clip.speed === canonicalSpeed) return clip;
    changed = true;
    return { ...clip, speed: canonicalSpeed };
  });
  return changed ? { ...state, clips } : state;
}

export function setSelectedClipSpeed(state: EditState, speed: Speed): EditState {
  if (!state.selectedClipId) return state;
  return setClipSpeed(state, state.selectedClipId, speed);
}

export function setAnnotation(
  state: EditState,
  annotation: AnnotationSettings | null,
): EditState {
  if (annotation && annotationSettingsError(annotation)) return state;
  if (annotationSettingsEqual(state.annotation, annotation)) return state;
  return { ...state, annotation: annotation ? { ...annotation } : null };
}

export function hasEdits(state: EditState): boolean {
  return state.annotation !== null || !(
    state.clips.length === 1 &&
    state.clips[0].sourceStartUs === 0 &&
    state.clips[0].sourceEndUs === state.sourceDurationUs &&
    state.clips[0].speed === 1
  );
}

export function selectedClip(state: EditState): Clip | null {
  return state.clips.find((clip) => clip.id === state.selectedClipId) ?? null;
}
