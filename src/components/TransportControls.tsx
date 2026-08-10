import { Pause, Play, Volume2 } from "lucide-react";
import { TimeDisplay } from "./TimeDisplay";

type Props = {
  playing: boolean;
  currentUs: number;
  durationUs: number;
  disabled: boolean;
  onToggle: () => void;
  onVolume: (volume: number) => void;
};

export function TransportControls(props: Props) {
  return (
    <div className="transport-row">
      <button className="transport-play" onClick={props.onToggle} disabled={props.disabled} title={props.playing ? "Pause" : "Play"} aria-label={props.playing ? "Pause" : "Play"}>
        {props.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <TimeDisplay currentUs={props.currentUs} durationUs={props.durationUs} />
      <div className="volume-control">
        <Volume2 size={16} aria-hidden="true" />
        <input aria-label="Volume" type="range" min="0" max="1" step="0.05" defaultValue="1" onChange={(event) => props.onVolume(Number(event.target.value))} />
      </div>
    </div>
  );
}
