import { describe, expect, it } from "vitest";
import {
  MAX_TIMELINE_ZOOM,
  MIN_TIMELINE_CLIP_WIDTH_PX,
  MIN_TIMELINE_ZOOM,
  createTimelineLayout,
  outputTimeToPixel,
  pixelToOutputTime,
} from "./timelineGeometry";

function createLayout(durationsUs: readonly number[], viewportWidthPx: number, zoom = 1) {
  return createTimelineLayout(durationsUs, { viewportWidthPx, zoom });
}

describe("timeline geometry", () => {
  it("keeps ordinary clips proportional and fills the viewport", () => {
    const layout = createLayout([2_000_000, 3_000_000, 5_000_000], 1_000);

    expect(layout).not.toBeNull();
    expect(layout!.segments.map((segment) => segment.widthPx)).toEqual([200, 300, 500]);
    expect(layout!.segments.map((segment) => segment.startPx)).toEqual([0, 200, 500]);
    expect(layout!.contentWidthPx).toBe(1_000);
    expect(layout!.overflowing).toBe(false);
  });

  it("floors a short first clip and maps its output boundary to the rendered edge", () => {
    const layout = createLayout([100_000, 9_900_000], 200)!;

    expect(layout.segments.map((segment) => segment.widthPx)).toEqual([16, 184]);
    expect(outputTimeToPixel(layout, 50_000)).toBe(8);
    expect(outputTimeToPixel(layout, 100_000)).toBe(16);
    expect(pixelToOutputTime(layout, 8)).toBe(50_000);
    expect(pixelToOutputTime(layout, 16)).toBe(100_000);
  });

  it("repeats floor allocation when a later share becomes too small", () => {
    const layout = createLayout([1_000, 16_000, 83_000], 100)!;

    expect(layout.segments.map((segment) => segment.widthPx)).toEqual([16, 16, 68]);
    expect(layout.segments.map((segment) => segment.startPx)).toEqual([0, 16, 32]);
    expect(outputTimeToPixel(layout, 17_000)).toBe(32);
  });

  it("supports a floored final clip and fractional remaining widths", () => {
    const layout = createLayout([49_000, 50_000, 1_000], 100)!;
    const widths = layout.segments.map((segment) => segment.widthPx);

    expect(widths[0]).toBeCloseTo(41.5757575758);
    expect(widths[1]).toBeCloseTo(42.4242424242);
    expect(widths[2]).toBe(16);
    expect(layout.contentWidthPx).toBe(100);
    expect(outputTimeToPixel(layout, 99_000)).toBe(84);
  });

  it("uses an exact minimum-width budget when clips cannot fit", () => {
    const layout = createLayout([1_000, 1_000, 8_000], 40)!;

    expect(layout.overflowing).toBe(true);
    expect(layout.segments.map((segment) => segment.widthPx)).toEqual([16, 16, 16]);
    expect(layout.baseContentWidthPx).toBe(48);
    expect(layout.contentWidthPx).toBe(48);
    expect(outputTimeToPixel(layout, 10_000)).toBe(48);
    expect(pixelToOutputTime(layout, 48)).toBe(10_000);
  });

  it("uniformly scales the minimum-constrained base layout", () => {
    const base = createLayout([100_000, 9_900_000], 200)!;
    const doubled = createLayout([100_000, 9_900_000], 200, 2)!;
    const maximum = createLayout([100_000, 9_900_000], 200, 32)!;

    expect(doubled.segments.map((segment) => segment.widthPx)).toEqual([32, 368]);
    expect(doubled.segments.map((segment) => segment.startPx)).toEqual([0, 32]);
    expect(doubled.contentWidthPx).toBe(400);
    expect(doubled.overflowing).toBe(true);
    expect(outputTimeToPixel(doubled, 100_000)).toBe(32);
    expect(pixelToOutputTime(doubled, 32)).toBe(100_000);

    for (let index = 0; index < base.segments.length; index += 1) {
      expect(maximum.segments[index].startPx).toBe(base.segments[index].startPx * 32);
      expect(maximum.segments[index].widthPx).toBe(base.segments[index].widthPx * 32);
    }
    expect(maximum.contentWidthPx).toBe(6_400);
  });

  it("round-trips times and clamps positions at timeline bounds", () => {
    const layout = createLayout([100_000, 9_900_000], 201, 2)!;

    for (const timeUs of [0, 25_000, 100_000, 5_050_000, 10_000_000]) {
      const positionPx = outputTimeToPixel(layout, timeUs);
      expect(positionPx).not.toBeNull();
      expect(pixelToOutputTime(layout, positionPx!)).toBe(timeUs);
    }
    expect(outputTimeToPixel(layout, -1)).toBe(0);
    expect(outputTimeToPixel(layout, 20_000_000)).toBe(layout.contentWidthPx);
    expect(pixelToOutputTime(layout, -1)).toBe(0);
    expect(pixelToOutputTime(layout, layout.contentWidthPx + 10)).toBe(10_000_000);
    expect(outputTimeToPixel(layout, Number.NaN)).toBeNull();
    expect(pixelToOutputTime(layout, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("rejects geometry that cannot produce valid segments", () => {
    expect(MIN_TIMELINE_CLIP_WIDTH_PX).toBe(16);
    expect(MIN_TIMELINE_ZOOM).toBe(1);
    expect(MAX_TIMELINE_ZOOM).toBe(32);
    expect(createLayout([], 100)).toBeNull();
    expect(createLayout([1], 0)).toBeNull();
    expect(createLayout([1], Number.NaN)).toBeNull();
    expect(createLayout([0], 100)).toBeNull();
    expect(createLayout([1.5], 100)).toBeNull();
    expect(createLayout([Number.MAX_SAFE_INTEGER, 1], 100)).toBeNull();
    expect(createLayout([1], 100, 0)).toBeNull();
    expect(createLayout([1], 100, 33)).toBeNull();
    expect(createLayout([1], 100, 1.5)).toBeNull();
    expect(createLayout([1], 100, Number.NaN)).toBeNull();
  });
});
