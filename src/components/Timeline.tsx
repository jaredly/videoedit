import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { clipOutputDurationUs, outputDurationUs, outputToSource } from "../domain/time";
import type { EditState } from "../domain/types";
import { TimelineClip } from "./TimelineClip";

type Props = {
  state: EditState;
  playheadUs: number;
  onSeek: (timeUs: number) => void;
  onSelect: (clipId: string) => void;
  onEdit: (clipId: string, trigger: HTMLButtonElement) => void;
};

export function Timeline({ state, playheadUs, onSeek, onSelect, onEdit }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const total = outputDurationUs(state.clips);
  const scrubbing = useRef(false);

  const scrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = trackRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || total <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const outputUs = Math.round(total * ratio);
    onSeek(outputUs);
    const mapped = outputToSource(state.clips, outputUs);
    if (mapped) onSelect(mapped.clip.id);
  };

  return (
    <div className="timeline-wrap">
      <div className="timeline-ruler"><span>0:00</span><span>EDITED TIMELINE</span><span>{Math.round(total / 1_000_000)}s</span></div>
      <div
        ref={trackRef}
        className="timeline-track"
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
        {state.clips.length === 0 ? <div className="empty-track">No clips</div> : state.clips.map((clip, index) => (
          <TimelineClip
            key={clip.id}
            clip={clip}
            index={index}
            selected={clip.id === state.selectedClipId}
            widthPercent={(clipOutputDurationUs(clip) / total) * 100}
            onSelect={() => onSelect(clip.id)}
            onEdit={(trigger) => onEdit(clip.id, trigger)}
          />
        ))}
        {total > 0 && <div className="playhead" style={{ left: `${Math.min(100, (playheadUs / total) * 100)}%` }}><i /></div>}
      </div>
    </div>
  );
}
