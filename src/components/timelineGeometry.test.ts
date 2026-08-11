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

  it("keeps the minimum fixed until a clip's natural zoomed width exceeds it", () => {
    const base = createLayout([100_000, 9_900_000], 200)!;
    const doubled = createLayout([100_000, 9_900_000], 200, 2)!;
    const quadrupled = createLayout([100_000, 9_900_000], 200, 4)!;
    const maximum = createLayout([100_000, 9_900_000], 200, 32)!;

    expect(base.segments.map((segment) => segment.widthPx)).toEqual([16, 184]);
    expect(doubled.segments.map((segment) => segment.widthPx)).toEqual([16, 384]);
    expect(quadrupled.segments.map((segment) => segment.widthPx)).toEqual([16, 784]);
    expect(maximum.segments.map((segment) => segment.widthPx)).toEqual([64, 6_336]);
    expect(doubled.segments.map((segment) => segment.startPx)).toEqual([0, 16]);
    expect(doubled.contentWidthPx).toBe(400);
    expect(quadrupled.contentWidthPx).toBe(800);
    expect(maximum.contentWidthPx).toBe(6_400);
    expect(doubled.overflowing).toBe(true);
    expect(outputTimeToPixel(doubled, 100_000)).toBe(16);
    expect(pixelToOutputTime(doubled, 16)).toBe(100_000);
  });

  it("uses natural zoomed widths at and above the minimum threshold", () => {
    const natural = createLayout([300_000, 9_700_000], 200, 4)!;
    const exactThreshold = createLayout([200_000, 9_800_000], 200, 4)!;

    expect(natural.segments.map((segment) => segment.widthPx)).toEqual([24, 776]);
    expect(outputTimeToPixel(natural, 300_000)).toBe(24);
    expect(pixelToOutputTime(natural, 24)).toBe(300_000);
    expect(exactThreshold.segments.map((segment) => segment.widthPx)).toEqual([16, 784]);
  });

  it("scales the total budget when minimum widths already overflow the viewport", () => {
    const durationsUs = [1_000, 1_000, 8_000];
    const expectedByZoom = new Map([
      [1, { contentWidthPx: 48, widths: [16, 16, 16] }],
      [2, { contentWidthPx: 96, widths: [16, 16, 64] }],
      [4, { contentWidthPx: 192, widths: [19.2, 19.2, 153.6] }],
      [32, { contentWidthPx: 1_536, widths: [153.6, 153.6, 1_228.8] }],
    ]);

    for (const [zoom, expected] of expectedByZoom) {
      const layout = createLayout(durationsUs, 40, zoom)!;
      expect(layout.baseContentWidthPx).toBe(48);
      expect(layout.contentWidthPx).toBe(expected.contentWidthPx);
      layout.segments.forEach((segment, index) => {
        expect(segment.widthPx).toBeCloseTo(expected.widths[index]);
      });
      expect(layout.segments.at(-1)!.startPx + layout.segments.at(-1)!.widthPx)
        .toBe(expected.contentWidthPx);
    }
  });

  it("round-trips a zoomed reallocated layout and clamps positions at timeline bounds", () => {
    const layout = createLayout([300_000, 9_700_000], 200, 4)!;

    for (const timeUs of [0, 150_000, 300_000, 5_150_000, 10_000_000]) {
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
    expect(MAX_TIMELINE_ZOOM).toBe(128);
    expect(createLayout([], 100)).toBeNull();
    expect(createLayout([1], 0)).toBeNull();
    expect(createLayout([1], Number.NaN)).toBeNull();
    expect(createLayout([0], 100)).toBeNull();
    expect(createLayout([1.5], 100)).toBeNull();
    expect(createLayout([Number.MAX_SAFE_INTEGER, 1], 100)).toBeNull();
    expect(createLayout([1], 100, 0)).toBeNull();
    expect(createLayout([1], 100, 129)).toBeNull();
    expect(createLayout([1], 100, 1.5)).toBeNull();
    expect(createLayout([1], 100, Number.NaN)).toBeNull();
  });
});
