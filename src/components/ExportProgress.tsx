type Props = {
  progress: number;
  timeRemaining: string;
};

export function ExportProgress({ progress, timeRemaining }: Props) {
  return (
    <div className="export-meter">
      <progress aria-label="Export progress" value={progress} max={1} />
      <span className="export-percentage">{Math.round(progress * 100)}%</span>
      <span className="export-eta" role="status" aria-live="polite" aria-atomic="true">
        {timeRemaining}
      </span>
    </div>
  );
}
