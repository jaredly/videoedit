import { formatTime } from "../domain/time";

export function TimeDisplay({ currentUs, durationUs }: { currentUs: number; durationUs: number }) {
  return <output className="time-display">{formatTime(currentUs)} <span>/</span> {formatTime(durationUs)}</output>;
}
