import { formatTime } from "../domain/time";
import { outputTimeToPixel, pixelToOutputTime, type TimelineLayout } from "./timelineGeometry";

export const TIMELINE_TICK_INTERVALS_US = [
  100_000,
  1_000_000,
  60_000_000,
  3_600_000_000,
] as const;
export const MIN_TIMELINE_TICK_SPACING_PX = 60;
export const MAX_RENDERED_TIMELINE_TICKS = 2_000;
const TICK_SPACING_EPSILON_PX = 1e-9;

export type TimelineTick = {
  timeUs: number;
  positionPx: number;
  label: string | null;
  alignment: "start" | "center" | "end";
};

type TickRange = {
  visibleStartPx?: number;
  visibleEndPx?: number;
  maxTicks?: number;
};

export function selectTimelineTickIntervalUs(layout: TimelineLayout | null): number | null {
  if (!layout || layout.segments.length === 0) return null;
  const leastDenseScale = Math.min(...layout.segments.map(({ widthPx, durationUs }) => (
    widthPx / durationUs
  )));
  if (!Number.isFinite(leastDenseScale) || leastDenseScale <= 0) return null;
  return TIMELINE_TICK_INTERVALS_US.find((intervalUs) => (
    intervalUs * leastDenseScale + TICK_SPACING_EPSILON_PX >= MIN_TIMELINE_TICK_SPACING_PX
  )) ?? TIMELINE_TICK_INTERVALS_US[TIMELINE_TICK_INTERVALS_US.length - 1];
}

export function formatTimelineTick(timeUs: number, intervalUs: number): string {
  if (
    intervalUs !== TIMELINE_TICK_INTERVALS_US[0] &&
    timeUs % TIMELINE_TICK_INTERVALS_US[1] === 0
  ) {
    return formatTime(timeUs);
  }
  const totalTenths = Math.max(0, Math.round(timeUs / TIMELINE_TICK_INTERVALS_US[0]));
  const hours = Math.floor(totalTenths / 36_000);
  const minutes = Math.floor((totalTenths % 36_000) / 600);
  const seconds = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  const body = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
  return hours > 0 ? `${hours}:${body}` : body;
}

export function createTimelineTicks(
  layout: TimelineLayout | null,
  intervalUs: number,
  {
    visibleStartPx = 0,
    visibleEndPx = layout?.contentWidthPx ?? 0,
    maxTicks = MAX_RENDERED_TIMELINE_TICKS,
  }: TickRange = {},
): TimelineTick[] {
  if (
    !layout ||
    !Number.isSafeInteger(intervalUs) ||
    intervalUs <= 0 ||
    !Number.isFinite(visibleStartPx) ||
    !Number.isFinite(visibleEndPx) ||
    !Number.isSafeInteger(maxTicks) ||
    maxTicks <= 0
  ) {
    return [];
  }

  const startPx = Math.max(0, Math.min(visibleStartPx, layout.contentWidthPx));
  const endPx = Math.max(startPx, Math.min(visibleEndPx, layout.contentWidthPx));
  const startUs = pixelToOutputTime(layout, startPx) ?? 0;
  const endUs = pixelToOutputTime(layout, endPx) ?? layout.totalDurationUs;
  let firstIndex = Math.max(0, Math.floor(startUs / intervalUs) - 1);
  let lastIndex = Math.min(
    Math.floor(layout.totalDurationUs / intervalUs),
    Math.ceil(endUs / intervalUs) + 1,
  );
  const rawCount = Math.max(0, lastIndex - firstIndex + 1);
  const stride = Math.max(1, Math.ceil(rawCount / maxTicks));
  if (stride > 1) firstIndex = Math.ceil(firstIndex / stride) * stride;

  const ticks: TimelineTick[] = [];
  for (let index = firstIndex; index <= lastIndex; index += stride) {
    const timeUs = index * intervalUs;
    const positionPx = outputTimeToPixel(layout, timeUs);
    if (positionPx === null) continue;
    const isStart = timeUs === 0;
    const isEnd = timeUs === layout.totalDurationUs;
    ticks.push({
      timeUs,
      positionPx,
      label: formatTimelineTick(timeUs, intervalUs),
      alignment: isStart ? "start" : isEnd ? "end" : "center",
    });
  }

  const finalIsRegular = layout.totalDurationUs % intervalUs === 0;
  const finalInRange = endPx === layout.contentWidthPx;
  const renderedFinalTick = ticks.at(-1)?.timeUs === layout.totalDurationUs;
  if (finalInRange && !renderedFinalTick) {
    const previousTimeUs = Math.floor(layout.totalDurationUs / intervalUs) * intervalUs;
    const previousPositionPx = outputTimeToPixel(layout, previousTimeUs) ?? 0;
    ticks.push({
      timeUs: layout.totalDurationUs,
      positionPx: layout.contentWidthPx,
      label: finalIsRegular || layout.contentWidthPx - previousPositionPx >= MIN_TIMELINE_TICK_SPACING_PX
        ? formatTimelineTick(layout.totalDurationUs, intervalUs)
        : null,
      alignment: "end",
    });
  }

  return ticks;
}
