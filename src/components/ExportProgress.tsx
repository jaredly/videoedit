export function ExportProgress({ progress }: { progress: number }) {
  return (
    <div className="export-meter">
      <progress value={progress} max={1} />
      <span>{Math.round(progress * 100)}%</span>
    </div>
  );
}
