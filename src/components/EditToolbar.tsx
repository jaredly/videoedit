import { Scissors, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { SPEED_PRESETS } from "../domain/speed";
import type { Speed } from "../domain/types";
import { MAX_TIMELINE_ZOOM, MIN_TIMELINE_ZOOM } from "./timelineGeometry";

type Props = {
  canSplit: boolean;
  canDelete: boolean;
  speed: Speed | null;
  timelineZoom: number;
  onSplit: () => void;
  onDelete: () => void;
  onSpeed: (speed: Speed) => void;
  onTimelineZoom: (zoom: number) => void;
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
      <div className="timeline-zoom-control" role="group" aria-label="Timeline zoom controls">
        <button
          className="icon-button timeline-zoom-button"
          onClick={() => props.onTimelineZoom(props.timelineZoom - 1)}
          disabled={props.timelineZoom <= MIN_TIMELINE_ZOOM}
          aria-label="Zoom timeline out"
          title="Zoom timeline out"
        ><ZoomOut size={15} /></button>
        <input
          className="timeline-zoom-range"
          type="range"
          min={MIN_TIMELINE_ZOOM}
          max={MAX_TIMELINE_ZOOM}
          step={1}
          value={props.timelineZoom}
          onChange={(event) => props.onTimelineZoom(event.currentTarget.valueAsNumber)}
          aria-label="Timeline zoom"
          aria-valuetext={`${props.timelineZoom}x`}
        />
        <output className="timeline-zoom-value" aria-label="Timeline zoom value">{props.timelineZoom}x</output>
        <button
          className="icon-button timeline-zoom-button"
          onClick={() => props.onTimelineZoom(props.timelineZoom + 1)}
          disabled={props.timelineZoom >= MAX_TIMELINE_ZOOM}
          aria-label="Zoom timeline in"
          title="Zoom timeline in"
        ><ZoomIn size={15} /></button>
      </div>
    </div>
  );
}
