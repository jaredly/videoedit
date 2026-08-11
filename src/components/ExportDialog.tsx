import { Check, FolderSearch, LoaderCircle, X } from "lucide-react";
import type { ExportStatus } from "../domain/types";
import { ExportProgress } from "./ExportProgress";

type Props = {
  status: ExportStatus;
  progress: number;
  timeRemaining: string;
  error: string | null;
  onCancel: () => void;
  onReveal: () => void;
  onDismiss: () => void;
};

export function ExportDialog(props: Props) {
  if (props.status === "idle") return null;
  const title = props.status === "completed" ? "Export complete" : props.status === "failed" ? "Export failed" : props.status === "cancelled" ? "Export cancelled" : "Exporting video";
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className={`export-status-icon ${props.status}`}>
          {props.status === "completed" ? <Check size={22} /> : props.status === "exporting" ? <LoaderCircle className="spin" size={22} /> : <X size={22} />}
        </div>
        <h2 id="export-title">{title}</h2>
        {props.status === "exporting" && (
          <ExportProgress progress={props.progress} timeRemaining={props.timeRemaining} />
        )}
        {props.error && <p className="dialog-error">{props.error}</p>}
        <div className="dialog-actions">
          {props.status === "exporting" ? (
            <button className="secondary-button" onClick={props.onCancel}>Cancel</button>
          ) : (
            <>
              {props.status === "completed" && <button className="primary-button" onClick={props.onReveal}><FolderSearch size={16} />Reveal in Finder</button>}
              <button className="secondary-button" onClick={props.onDismiss}>Done</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
