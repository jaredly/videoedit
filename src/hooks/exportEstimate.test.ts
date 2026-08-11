import { describe, expect, it } from "vitest";
import {
  EXPORT_ESTIMATE_WARMUP_MS,
  createExportEstimateState,
  formatExportTimeRemaining,
  updateExportEstimate,
} from "./exportEstimate";

describe("export estimate", () => {
  it("ignores invalid and nonadvancing samples", () => {
    const empty = createExportEstimateState();
    for (const [progress, timeMs] of [
      [0, 0],
      [-0.1, 0],
      [1, 0],
      [Number.NaN, 0],
      [0.1, -1],
      [0.1, Number.POSITIVE_INFINITY],
    ]) {
      expect(updateExportEstimate(empty, progress, timeMs)).toEqual({
        state: empty,
        remainingSeconds: null,
      });
    }

    const first = updateExportEstimate(empty, 0.1, 100);
    expect(first.remainingSeconds).toBeNull();
    for (const [progress, timeMs] of [
      [0.1, 2_500],
      [0.05, 2_500],
      [0.2, 100],
      [0.2, 99],
    ]) {
      const result = updateExportEstimate(first.state, progress, timeMs);
      expect(result.state).toBe(first.state);
      expect(result.remainingSeconds).toBeNull();
    }
  });

  it("waits for warm-up before projecting a linear rate", () => {
    const first = updateExportEstimate(createExportEstimateState(), 0.1, 0);
    const early = updateExportEstimate(first.state, 0.2, EXPORT_ESTIMATE_WARMUP_MS - 1);
    const ready = updateExportEstimate(early.state, 0.3, EXPORT_ESTIMATE_WARMUP_MS);

    expect(early.remainingSeconds).toBeNull();
    expect(ready.remainingSeconds).toBeCloseTo(7);

    const duplicate = updateExportEstimate(ready.state, 0.3, 3_000);
    const regression = updateExportEstimate(ready.state, 0.25, 3_000);
    expect(duplicate.state).toBe(ready.state);
    expect(duplicate.remainingSeconds).toBeCloseTo(7);
    expect(regression.state).toBe(ready.state);
    expect(regression.remainingSeconds).toBeCloseTo(7);
  });

  it("uses recent progress after pruning the rolling window", () => {
    let state = createExportEstimateState();
    for (const [progress, timeMs] of [
      [0.1, 0],
      [0.11, 5_000],
      [0.12, 10_000],
      [0.62, 15_000],
    ]) {
      state = updateExportEstimate(state, progress, timeMs).state;
    }
    const result = updateExportEstimate(state, 0.92, 20_000);

    expect(result.state.samples[0]).toEqual({ progress: 0.12, timeMs: 10_000 });
    expect(result.state.samples).toHaveLength(3);
    expect(result.remainingSeconds).toBeCloseTo(1);
  });
});

describe("export time remaining formatting", () => {
  it("formats estimating and finishing states defensively", () => {
    expect(formatExportTimeRemaining(0, null)).toBe("Estimating time remaining...");
    expect(formatExportTimeRemaining(0.5, Number.NaN)).toBe("Estimating time remaining...");
    expect(formatExportTimeRemaining(-1, 10)).toBe("Estimating time remaining...");
    expect(formatExportTimeRemaining(Number.NaN, 10)).toBe("Estimating time remaining...");
    expect(formatExportTimeRemaining(1, null)).toBe("Finishing export...");
    expect(formatExportTimeRemaining(2, 10)).toBe("Finishing export...");
  });

  it("rounds seconds upward in five-second buckets", () => {
    expect(formatExportTimeRemaining(0.5, 0.1)).toBe("About 5 seconds remaining");
    expect(formatExportTimeRemaining(0.5, 5)).toBe("About 5 seconds remaining");
    expect(formatExportTimeRemaining(0.5, 5.01)).toBe("About 10 seconds remaining");
    expect(formatExportTimeRemaining(0.5, 59.1)).toBe("About 60 seconds remaining");
  });

  it("formats minute and hour boundaries", () => {
    expect(formatExportTimeRemaining(0.5, 60)).toBe("About 1 minute remaining");
    expect(formatExportTimeRemaining(0.5, 60.01)).toBe("About 2 minutes remaining");
    expect(formatExportTimeRemaining(0.5, 3_540)).toBe("About 59 minutes remaining");
    expect(formatExportTimeRemaining(0.5, 3_600)).toBe("About 60 minutes remaining");
    expect(formatExportTimeRemaining(0.5, 3_600.01)).toBe("About 1 hour 1 minute remaining");
    expect(formatExportTimeRemaining(0.5, 7_200)).toBe("About 2 hours remaining");
    expect(formatExportTimeRemaining(0.5, 10_860)).toBe("About 3 hours 1 minute remaining");
  });
});
