export type History<T> = {
  past: T[];
  present: T;
  future: T[];
  limit: number;
};

export function createHistory<T>(initial: T, limit = 50): History<T> {
  return { past: [], present: initial, future: [], limit: Math.max(1, limit) };
}

export function pushHistory<T>(history: History<T>, next: T): History<T> {
  if (Object.is(history.present, next)) return history;
  return {
    ...history,
    past: [...history.past, history.present].slice(-history.limit),
    present: next,
    future: [],
  };
}

export function undo<T>(history: History<T>): History<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return {
    ...history,
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, history.limit),
  };
}

export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (next === undefined) return history;
  return {
    ...history,
    past: [...history.past, history.present].slice(-history.limit),
    present: next,
    future: history.future.slice(1),
  };
}
