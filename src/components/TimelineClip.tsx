import type { Clip } from "../domain/types";
import { formatSpeed } from "../domain/speed";
import { formatTime } from "../domain/time";

type Props = {
  clip: Clip;
  index: number;
  selected: boolean;
  widthPercent: number;
  onSelect: () => void;
  onEdit: (trigger: HTMLButtonElement) => void;
};

export function TimelineClip({ clip, index, selected, widthPercent, onSelect, onEdit }: Props) {
  const speed = formatSpeed(clip.speed);
  return (
    <button
      className={`timeline-clip clip-${index % 4}${selected ? " selected" : ""}`}
      style={{ flex: "0 0 auto", width: `${widthPercent}%` }}
      onClick={(event) => { event.stopPropagation(); onSelect(); }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onEdit(event.currentTarget);
      }}
      aria-label={`Clip ${index + 1}, ${speed}x`}
      title={`${formatTime(clip.sourceStartUs)} - ${formatTime(clip.sourceEndUs)} at ${speed}x`}
    >
      <span>Clip {index + 1}</span><b>{speed}x</b>
    </button>
  );
}
