import { useCallback, useEffect, useState } from "react";
import {
  createInitialState,
  deleteSelectedClip,
  selectClip,
  setClipSpeed,
  setSelectedClipSpeed,
  splitClip,
} from "../domain/clips";
import { createHistory, pushHistory, redo, undo, type History } from "../domain/history";
import type { EditState, Speed } from "../domain/types";

export function useEditorState(sourceDurationUs: number | null) {
  const [history, setHistory] = useState<History<EditState> | null>(null);

  useEffect(() => {
    setHistory(sourceDurationUs ? createHistory(createInitialState(sourceDurationUs)) : null);
  }, [sourceDurationUs]);

  const edit = useCallback((operation: (state: EditState) => EditState) => {
    setHistory((current) => {
      if (!current) return current;
      return pushHistory(current, operation(current.present));
    });
  }, []);

  const split = useCallback((sourceTimeUs: number) => edit((state) => splitClip(state, sourceTimeUs)), [edit]);
  const remove = useCallback(() => edit(deleteSelectedClip), [edit]);
  const setSpeed = useCallback((speed: Speed) => edit((state) => setSelectedClipSpeed(state, speed)), [edit]);
  const setSpeedForClip = useCallback(
    (clipId: string, speed: Speed) => edit((state) => setClipSpeed(state, clipId, speed)),
    [edit],
  );
  const select = useCallback((clipId: string | null) => {
    setHistory((current) => current ? { ...current, present: selectClip(current.present, clipId) } : current);
  }, []);

  return {
    state: history?.present ?? null,
    canUndo: Boolean(history?.past.length),
    canRedo: Boolean(history?.future.length),
    split,
    remove,
    setSpeed,
    setSpeedForClip,
    select,
    undo: useCallback(() => setHistory((current) => current ? undo(current) : current), []),
    redo: useCallback(() => setHistory((current) => current ? redo(current) : current), []),
  };
}
