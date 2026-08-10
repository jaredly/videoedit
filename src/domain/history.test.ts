import { describe, expect, it } from "vitest";
import { createHistory, pushHistory, redo, undo } from "./history";

describe("history", () => {
  it("undoes, redoes, branches, and respects its bound", () => {
    let history = createHistory(0, 2);
    history = pushHistory(history, 1);
    history = pushHistory(history, 2);
    history = pushHistory(history, 3);
    expect(history.past).toEqual([1, 2]);
    history = undo(history);
    expect(history.present).toBe(2);
    history = redo(history);
    expect(history.present).toBe(3);
    history = undo(history);
    history = pushHistory(history, 4);
    expect(history.future).toEqual([]);
    expect(history.present).toBe(4);
  });
});
