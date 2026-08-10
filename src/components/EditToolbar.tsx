import { Scissors, Trash2 } from "lucide-react";
import { SPEED_PRESETS } from "../domain/speed";
import type { Speed } from "../domain/types";

type Props = {
  canSplit: boolean;
  canDelete: boolean;
  speed: Speed | null;
  onSplit: () => void;
  onDelete: () => void;
  onSpeed: (speed: Speed) => void;
};

export function EditToolbar(props: Props) {
  return (
    <div className="edit-toolbar">
      <button className="edit-command" onClick={props.onSplit} disabled={!props.canSplit} title="Split at playhead"><Scissors size={16} /><span>Split</span></button>
      <button className="edit-command danger" onClick={props.onDelete} disabled={!props.canDelete} title="Delete selected clip"><Trash2 size={16} /><span>Delete</span></button>
      <div className="toolbar-divider" />
      <span className="speed-label">Speed</span>
      <div className="segmented-control" aria-label="Clip speed">
        {SPEED_PRESETS.map((speed) => (
          <button key={speed} className={props.speed === speed ? "active" : ""} onClick={() => props.onSpeed(speed)} disabled={props.speed === null} aria-pressed={props.speed === speed}>{speed}x</button>
        ))}
      </div>
    </div>
  );
}
