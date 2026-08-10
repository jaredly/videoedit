import { AlertTriangle } from "lucide-react";

type Props = {
  message: string;
  onDismiss: () => void;
};

export function ProjectErrorDialog({ message, onDismiss }: Props) {
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="project-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="project-error-title">
        <div className="project-error-icon"><AlertTriangle size={20} /></div>
        <h2 id="project-error-title">Project action failed</h2>
        <p>{message}</p>
        <div className="dialog-actions">
          <button className="secondary-button" onClick={onDismiss}>Dismiss</button>
        </div>
      </section>
    </div>
  );
}
