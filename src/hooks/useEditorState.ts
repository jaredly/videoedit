import { useCallback, useState } from "react";
import {
  createInitialState,
  createRestoredState,
  deleteSelectedClip,
  selectClip,
  setClipSpeed,
  setAnnotation,
  setSelectedClipSpeed,
  splitClip,
} from "../domain/clips";
import { createHistory, pushHistory, redo, undo, type History } from "../domain/history";
import type { AnnotationSettings, Clip, EditState, Speed } from "../domain/types";

type EditorSession = {
  mediaId: string;
  history: History<EditState>;
};

export function useEditorState() {
  const [session, setSession] = useState<EditorSession | null>(null);

  const setHistory = useCallback((update: (current: History<EditState>) => History<EditState>) => {
    setSession((current) => current ? { ...current, history: update(current.history) } : current);
  }, []);

  const edit = useCallback((operation: (state: EditState) => EditState) => {
    setHistory((current) => pushHistory(current, operation(current.present)));
  }, [setHistory]);

  const split = useCallback((sourceTimeUs: number) => edit((state) => splitClip(state, sourceTimeUs)), [edit]);
  const remove = useCallback(() => edit(deleteSelectedClip), [edit]);
  const setSpeed = useCallback((speed: Speed) => edit((state) => setSelectedClipSpeed(state, speed)), [edit]);
  const setSpeedForClip = useCallback(
    (clipId: string, speed: Speed) => edit((state) => setClipSpeed(state, clipId, speed)),
    [edit],
  );
  const setAnnotationSettings = useCallback(
    (annotation: AnnotationSettings | null) => edit((state) => setAnnotation(state, annotation)),
    [edit],
  );
  const select = useCallback((clipId: string | null) => {
    setHistory((current) => ({ ...current, present: selectClip(current.present, clipId) }));
  }, [setHistory]);

  const start = useCallback((mediaId: string, sourceDurationUs: number) => {
    const initial = createInitialState(sourceDurationUs);
    setSession({ mediaId, history: createHistory(initial) });
  }, []);

  const restore = useCallback((
    mediaId: string,
    sourceDurationUs: number,
    clips: Clip[],
    annotation: AnnotationSettings | null = null,
  ) => {
    const restored = createRestoredState(sourceDurationUs, clips, annotation);
    setSession({ mediaId, history: createHistory(restored) });
  }, []);

  const clear = useCallback(() => setSession(null), []);

  return {
    mediaId: session?.mediaId ?? null,
    state: session?.history.present ?? null,
    canUndo: Boolean(session?.history.past.length),
    canRedo: Boolean(session?.history.future.length),
    start,
    restore,
    clear,
    split,
    remove,
    setSpeed,
    setSpeedForClip,
    setAnnotation: setAnnotationSettings,
    select,
    undo: useCallback(() => setHistory(undo), [setHistory]),
    redo: useCallback(() => setHistory(redo), [setHistory]),
  };
}
