import type { Clip } from "../domain/types";
import { formatSpeed } from "../domain/speed";
import { formatTime } from "../domain/time";
import { MIN_TIMELINE_CLIP_WIDTH_PX } from "./timelineGeometry";

type Props = {
  clip: Clip;
  index: number;
  selected: boolean;
  width: number | string;
  onSelect: () => void;
  onEdit: (trigger: HTMLButtonElement) => void;
};

export function TimelineClip({ clip, index, selected, width, onSelect, onEdit }: Props) {
  const speed = formatSpeed(clip.speed);
  return (
    <button
      className={`timeline-clip clip-${index % 4}${selected ? " selected" : ""}`}
      style={{ flex: "0 0 auto", width, minWidth: MIN_TIMELINE_CLIP_WIDTH_PX }}
      onClick={(event) => { event.stopPropagation(); onSelect(); }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onEdit(event.currentTarget);
      }}
      aria-label={`Clip ${index + 1}, ${speed}x`}
      title={`${formatTime(clip.sourceStartUs)} - ${formatTime(clip.sourceEndUs)} at ${speed}x`}
    >
      <span className="timeline-clip-content"><span>Clip {index + 1}</span><b>{speed}x</b></span>
    </button>
  );
}
