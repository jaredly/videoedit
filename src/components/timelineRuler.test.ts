import { describe, expect, it } from "vitest";
import { createTimelineLayout } from "./timelineGeometry";
import {
  createTimelineTicks,
  formatTimelineTick,
  MAX_RENDERED_TIMELINE_TICKS,
  MIN_TIMELINE_TICK_SPACING_PX,
  selectTimelineTickIntervalUs,
  TIMELINE_TICK_INTERVALS_US,
} from "./timelineRuler";

function layout(durationUs: number, viewportWidthPx: number, zoom = 1) {
  return createTimelineLayout([durationUs], { viewportWidthPx, zoom })!;
}

describe("timeline ruler", () => {
  it("selects the first interval with at least 60px spacing", () => {
    expect(MIN_TIMELINE_TICK_SPACING_PX).toBe(60);
    expect(selectTimelineTickIntervalUs(layout(1_000_000, 600))).toBe(100_000);
    expect(selectTimelineTickIntervalUs(layout(1_000_000, 599))).toBe(1_000_000);
    expect(selectTimelineTickIntervalUs(layout(120_000_000, 600))).toBe(60_000_000);
    expect(selectTimelineTickIntervalUs(layout(7_200_000_000, 600))).toBe(3_600_000_000);
    expect(selectTimelineTickIntervalUs(layout(360_000_000_000, 600))).toBe(3_600_000_000);
    expect(selectTimelineTickIntervalUs(null)).toBeNull();
  });

  it("uses the least-dense segment instead of the average layout scale", () => {
    const piecewise = createTimelineLayout([100_000, 9_900_000], {
      viewportWidthPx: 600,
      zoom: 1,
    })!;

    expect(piecewise.contentWidthPx / piecewise.totalDurationUs * 1_000_000).toBe(60);
    expect(piecewise.segments[1].widthPx / piecewise.segments[1].durationUs * 1_000_000)
      .toBeLessThan(60);
    expect(selectTimelineTickIntervalUs(piecewise)).toBe(60_000_000);
  });

  it("formats tenths and whole-second scales deterministically", () => {
    expect(formatTimelineTick(0, 100_000)).toBe("00:00.0");
    expect(formatTimelineTick(61_200_000, 100_000)).toBe("01:01.2");
    expect(formatTimelineTick(3_661_900_000, 100_000)).toBe("1:01:01.9");
    expect(formatTimelineTick(61_000_000, 1_000_000)).toBe("01:01");
    expect(formatTimelineTick(3_661_000_000, 60_000_000)).toBe("1:01:01");
  });

  it("positions exact tick times through piecewise geometry", () => {
    const piecewise = createTimelineLayout([100_000, 9_900_000], {
      viewportWidthPx: 200,
      zoom: 2,
    })!;
    const ticks = createTimelineTicks(piecewise, 100_000);

    expect(ticks.find(({ timeUs }) => timeUs === 0)).toMatchObject({
      positionPx: 0,
      alignment: "start",
    });
    expect(ticks.find(({ timeUs }) => timeUs === 100_000)).toMatchObject({
      positionPx: 16,
      alignment: "center",
    });
    expect(ticks.at(-1)).toMatchObject({
      timeUs: 10_000_000,
      positionPx: 400,
      alignment: "end",
    });
  });

  it("omits a colliding partial-end label but preserves its mark", () => {
    const shortEnd = layout(1_050_000, 600);
    const ticks = createTimelineTicks(shortEnd, 1_000_000);

    expect(ticks.at(-1)).toEqual({
      timeUs: 1_050_000,
      positionPx: 600,
      label: null,
      alignment: "end",
    });

    const clearEnd = layout(1_500_000, 600);
    expect(createTimelineTicks(clearEnd, 1_000_000).at(-1)?.label).toBe("00:01.5");
  });

  it("restricts ticks to a buffered visible range and caps extreme output", () => {
    const long = layout(10_000_000, 10_000);
    const visible = createTimelineTicks(long, 100_000, {
      visibleStartPx: 4_000,
      visibleEndPx: 5_000,
    });

    expect(visible[0].timeUs).toBe(3_900_000);
    expect(visible.at(-1)?.timeUs).toBe(5_100_000);

    const extreme = layout(10_000_000_000, 10_000);
    const capped = createTimelineTicks(extreme, TIMELINE_TICK_INTERVALS_US[0], {
      maxTicks: 10,
    });
    expect(capped.length).toBeLessThanOrEqual(11);
    expect(capped.at(-1)?.timeUs).toBe(extreme.totalDurationUs);
    expect(MAX_RENDERED_TIMELINE_TICKS).toBe(2_000);
  });

  it("rejects invalid tick requests", () => {
    const value = layout(1_000_000, 600);
    expect(createTimelineTicks(null, 1_000_000)).toEqual([]);
    expect(createTimelineTicks(value, 0)).toEqual([]);
    expect(createTimelineTicks(value, 1.5)).toEqual([]);
    expect(createTimelineTicks(value, 1_000_000, { visibleStartPx: Number.NaN })).toEqual([]);
    expect(createTimelineTicks(value, 1_000_000, { maxTicks: 0 })).toEqual([]);
    expect(TIMELINE_TICK_INTERVALS_US).toEqual([100_000, 1_000_000, 60_000_000, 3_600_000_000]);
  });
});
