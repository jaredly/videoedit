export const MIN_TIMELINE_CLIP_WIDTH_PX = 16;
export const MIN_TIMELINE_ZOOM = 1;
export const MAX_TIMELINE_ZOOM = 32;

export type TimelineLayoutOptions = {
  viewportWidthPx: number;
  zoom: number;
};

export type TimelineSegment = {
  clipIndex: number;
  startUs: number;
  durationUs: number;
  startPx: number;
  widthPx: number;
};

export type TimelineLayout = {
  segments: TimelineSegment[];
  totalDurationUs: number;
  viewportWidthPx: number;
  baseContentWidthPx: number;
  contentWidthPx: number;
  zoom: number;
  overflowing: boolean;
};

function fittedWidths(durationsUs: readonly number[], totalDurationUs: number, viewportWidthPx: number): number[] {
  const widths = durationsUs.map(() => 0);
  let unresolved = durationsUs.map((_, index) => index);
  let remainingDurationUs = totalDurationUs;
  let remainingWidthPx = viewportWidthPx;

  while (unresolved.length > 0) {
    const belowMinimum = unresolved.filter((index) => (
      (durationsUs[index] / remainingDurationUs) * remainingWidthPx < MIN_TIMELINE_CLIP_WIDTH_PX
    ));

    if (belowMinimum.length === 0) {
      for (const index of unresolved) {
        widths[index] = (durationsUs[index] / remainingDurationUs) * remainingWidthPx;
      }
      break;
    }

    const belowMinimumSet = new Set(belowMinimum);
    for (const index of belowMinimum) {
      widths[index] = MIN_TIMELINE_CLIP_WIDTH_PX;
      remainingWidthPx -= MIN_TIMELINE_CLIP_WIDTH_PX;
      remainingDurationUs -= durationsUs[index];
    }
    unresolved = unresolved.filter((index) => !belowMinimumSet.has(index));
  }

  const correction = viewportWidthPx - widths.reduce((sum, width) => sum + width, 0);
  widths[widths.length - 1] += correction;
  return widths;
}

export function createTimelineLayout(
  durationsUs: readonly number[],
  { viewportWidthPx, zoom }: TimelineLayoutOptions,
): TimelineLayout | null {
  if (
    durationsUs.length === 0 ||
    !Number.isFinite(viewportWidthPx) ||
    viewportWidthPx <= 0 ||
    !Number.isInteger(zoom) ||
    zoom < MIN_TIMELINE_ZOOM ||
    zoom > MAX_TIMELINE_ZOOM ||
    durationsUs.some((durationUs) => !Number.isSafeInteger(durationUs) || durationUs <= 0)
  ) {
    return null;
  }

  const totalDurationUs = durationsUs.reduce((total, durationUs) => total + durationUs, 0);
  if (!Number.isSafeInteger(totalDurationUs) || totalDurationUs <= 0) return null;

  const minimumContentWidthPx = durationsUs.length * MIN_TIMELINE_CLIP_WIDTH_PX;
  const baseContentWidthPx = Math.max(minimumContentWidthPx, viewportWidthPx);
  const contentWidthPx = baseContentWidthPx * zoom;
  if (!Number.isFinite(contentWidthPx)) return null;

  const widths = fittedWidths(durationsUs, totalDurationUs, baseContentWidthPx)
    .map((widthPx) => widthPx * zoom);
  widths[widths.length - 1] += contentWidthPx - widths.reduce((sum, widthPx) => sum + widthPx, 0);

  let startUs = 0;
  let startPx = 0;
  const segments = durationsUs.map((durationUs, clipIndex) => {
    const segment = { clipIndex, startUs, durationUs, startPx, widthPx: widths[clipIndex] };
    startUs += durationUs;
    startPx += widths[clipIndex];
    return segment;
  });

  return {
    segments,
    totalDurationUs,
    viewportWidthPx,
    baseContentWidthPx,
    contentWidthPx,
    zoom,
    overflowing: contentWidthPx > viewportWidthPx,
  };
}

export function outputTimeToPixel(layout: TimelineLayout, outputTimeUs: number): number | null {
  if (!Number.isFinite(outputTimeUs)) return null;
  const timeUs = Math.max(0, Math.min(outputTimeUs, layout.totalDurationUs));
  if (timeUs === layout.totalDurationUs) return layout.contentWidthPx;

  const segment = layout.segments.find(({ startUs, durationUs }) => timeUs < startUs + durationUs);
  if (!segment) return null;
  return segment.startPx + ((timeUs - segment.startUs) / segment.durationUs) * segment.widthPx;
}

export function pixelToOutputTime(layout: TimelineLayout, contentPositionPx: number): number | null {
  if (!Number.isFinite(contentPositionPx)) return null;
  const positionPx = Math.max(0, Math.min(contentPositionPx, layout.contentWidthPx));
  if (positionPx === layout.contentWidthPx) return layout.totalDurationUs;

  const segment = layout.segments.find(({ startPx, widthPx }) => positionPx < startPx + widthPx);
  if (!segment) return null;
  const outputTimeUs = segment.startUs
    + ((positionPx - segment.startPx) / segment.widthPx) * segment.durationUs;
  return Math.max(segment.startUs, Math.min(segment.startUs + segment.durationUs, Math.round(outputTimeUs)));
}
