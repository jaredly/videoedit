import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clipOutputDurationUs, outputDurationUs, outputToSource } from "../domain/time";
import type { EditState } from "../domain/types";
import { TimelineClip } from "./TimelineClip";
import {
  createTimelineLayout,
  outputTimeToPixel,
  pixelToOutputTime,
  type TimelineLayout,
} from "./timelineGeometry";
import { createTimelineTicks, selectTimelineTickIntervalUs } from "./timelineRuler";

type Props = {
  state: EditState;
  playheadUs: number;
  zoom: number;
  onSeek: (timeUs: number) => void;
  onSelect: (clipId: string) => void;
  onEdit: (clipId: string, trigger: HTMLButtonElement) => void;
};

type PreviousView = {
  layout: TimelineLayout;
  zoom: number;
};

export function Timeline({ state, playheadUs, zoom, onSeek, onSelect, onEdit }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const previousViewRef = useRef<PreviousView | null>(null);
  const lastScrollLeftPxRef = useRef(0);
  const total = outputDurationUs(state.clips);
  const scrubbing = useRef(false);
  const [trackWidthPx, setTrackWidthPx] = useState(0);
  const [visibleScrollLeftPx, setVisibleScrollLeftPx] = useState(0);
  const clipDurationsUs = useMemo(() => state.clips.map(clipOutputDurationUs), [state.clips]);
  const layout = useMemo(
    () => createTimelineLayout(clipDurationsUs, { viewportWidthPx: trackWidthPx, zoom }),
    [clipDurationsUs, trackWidthPx, zoom],
  );
  const playheadPx = layout ? outputTimeToPixel(layout, playheadUs) : null;
  const tickIntervalUs = useMemo(() => selectTimelineTickIntervalUs(layout), [layout]);
  const ticks = useMemo(() => tickIntervalUs === null ? [] : createTimelineTicks(
    layout,
    tickIntervalUs,
    {
      visibleStartPx: visibleScrollLeftPx,
      visibleEndPx: visibleScrollLeftPx + trackWidthPx,
    },
  ), [layout, tickIntervalUs, trackWidthPx, visibleScrollLeftPx]);

  const synchronizeScroll = useCallback((requestedScrollLeft?: number) => {
    const track = trackRef.current;
    if (!track) return;
    if (requestedScrollLeft !== undefined && track.scrollLeft !== requestedScrollLeft) {
      track.scrollLeft = requestedScrollLeft;
    }
    const scrollLeft = track.scrollLeft;
    lastScrollLeftPxRef.current = scrollLeft;
    if (rulerRef.current && rulerRef.current.scrollLeft !== scrollLeft) {
      rulerRef.current.scrollLeft = scrollLeft;
    }
    setVisibleScrollLeftPx((current) => current === scrollLeft ? current : scrollLeft);
  }, []);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const updateWidth = () => {
      const width = track.clientWidth;
      setTrackWidthPx((current) => current === width ? current : width);
    };
    updateWidth();
    const supportsResizeObserver = typeof globalThis.ResizeObserver === "function";
    if (supportsResizeObserver) {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(track);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !layout || playheadPx === null) return;
    const previousView = previousViewRef.current;
    const viewportWidthPx = track.clientWidth;
    const maxScrollLeftPx = Math.max(0, layout.contentWidthPx - viewportWidthPx);
    let nextScrollLeftPx = track.scrollLeft;

    if (previousView && previousView.zoom !== zoom) {
      const oldScrollLeftPx = lastScrollLeftPxRef.current;
      const oldPlayheadPx = outputTimeToPixel(previousView.layout, playheadUs);
      if (
        oldPlayheadPx !== null &&
        oldPlayheadPx >= oldScrollLeftPx &&
        oldPlayheadPx <= oldScrollLeftPx + viewportWidthPx
      ) {
        nextScrollLeftPx = playheadPx - (oldPlayheadPx - oldScrollLeftPx);
      } else {
        const centerTimeUs = pixelToOutputTime(
          previousView.layout,
          oldScrollLeftPx + viewportWidthPx / 2,
        );
        const centerPositionPx = centerTimeUs === null ? null : outputTimeToPixel(layout, centerTimeUs);
        if (centerPositionPx !== null) nextScrollLeftPx = centerPositionPx - viewportWidthPx / 2;
      }
    } else if (!layout.overflowing) {
      nextScrollLeftPx = 0;
    } else {
      const visibleStartPx = track.scrollLeft;
      const visibleEndPx = visibleStartPx + viewportWidthPx;
      if (playheadPx < visibleStartPx) nextScrollLeftPx = playheadPx;
      else if (playheadPx > visibleEndPx) nextScrollLeftPx = playheadPx - viewportWidthPx;
    }

    synchronizeScroll(Math.max(0, Math.min(nextScrollLeftPx, maxScrollLeftPx)));
    previousViewRef.current = { layout, zoom };
  }, [layout, playheadPx, playheadUs, synchronizeScroll, zoom]);

  const scrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    const bounds = track?.getBoundingClientRect();
    if (!track || !bounds || bounds.width <= 0 || total <= 0) return;
    const outputUs = layout
      ? pixelToOutputTime(layout, event.clientX - bounds.left - track.clientLeft + track.scrollLeft)
      : Math.round(total * Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)));
    if (outputUs === null) return;
    onSeek(outputUs);
    const mapped = outputToSource(state.clips, outputUs);
    if (mapped) onSelect(mapped.clip.id);
  };

  return (
    <div className="timeline-wrap">
      <div ref={rulerRef} className="timeline-ruler" aria-label="Timeline ruler">
        <div
          className="timeline-ruler-content"
          style={layout ? { width: layout.contentWidthPx } : undefined}
        >
          {ticks.map((tick) => (
            <span
              key={tick.timeUs}
              className={`timeline-tick align-${tick.alignment}`}
              style={{ left: tick.positionPx }}
              data-time-us={tick.timeUs}
            >
              {tick.label && <span className="timeline-tick-label">{tick.label}</span>}
            </span>
          ))}
        </div>
      </div>
      <div
        ref={trackRef}
        className="timeline-track"
        onScroll={() => synchronizeScroll()}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          scrubbing.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          scrub(event);
        }}
        onPointerMove={(event) => { if (scrubbing.current) scrub(event); }}
        onPointerUp={() => { scrubbing.current = false; }}
        onPointerCancel={() => { scrubbing.current = false; }}
      >
        <div
          className="timeline-content"
          style={layout ? { width: layout.contentWidthPx } : undefined}
        >
          {state.clips.length === 0 ? <div className="empty-track">No clips</div> : state.clips.map((clip, index) => (
            <TimelineClip
              key={clip.id}
              clip={clip}
              index={index}
              selected={clip.id === state.selectedClipId}
              width={layout?.segments[index]?.widthPx ?? `${(clipOutputDurationUs(clip) / total) * 100}%`}
              onSelect={() => onSelect(clip.id)}
              onEdit={(trigger) => onEdit(clip.id, trigger)}
            />
          ))}
          {total > 0 && (
            <div
              className="playhead"
              style={{
                left: playheadPx === null
                  ? `${Math.max(0, Math.min(100, (playheadUs / total) * 100))}%`
                  : playheadPx,
              }}
            ><i /></div>
          )}
        </div>
      </div>
    </div>
  );
}
