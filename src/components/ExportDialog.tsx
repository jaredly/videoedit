import { useEffect, useRef } from "react";
import { Check, Download, FolderSearch, LoaderCircle, RotateCcw, X } from "lucide-react";
import type { ExportCadence, ExportPhase, ExportProfile, ExportSettings } from "../domain/types";
import { ExportProgress } from "./ExportProgress";

type Props = {
  phase: ExportPhase;
  profiles: ExportProfile[];
  settings: ExportSettings | null;
  selectedProfile: ExportProfile | null;
  progress: number;
  timeRemaining: string;
  error: string | null;
  canCancel: boolean;
  onProfileChange: (profileId: string) => void;
  onCadenceChange: (cadence: ExportCadence) => void;
  onSubmit: () => void;
  onRetryProfiles: () => void;
  onCancel: () => void;
  onReveal: () => void;
  onExportAnother: () => void;
  onDismiss: () => void;
};

export function ExportDialog(props: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const formatRef = useRef<HTMLSelectElement>(null);
  const dismissible = !["exporting", "choosing-destination"].includes(props.phase);

  useEffect(() => {
    if (props.phase === "closed") return;
    const frame = window.requestAnimationFrame(() => {
      (props.phase === "configure" && props.profiles.length > 0
        ? formatRef.current
        : dialogRef.current?.querySelector<HTMLElement>("button, select"))?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dismissible) {
        event.preventDefault();
        props.onDismiss();
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const controls = [...dialogRef.current.querySelectorAll<HTMLElement>(
        "button:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex='-1'])",
      )];
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener("keydown", onKeyDown); };
  }, [dismissible, props.onDismiss, props.phase, props.profiles.length]);

  if (props.phase === "closed") return null;
  const terminal = ["completed", "failed", "cancelled"].includes(props.phase);
  const title = props.phase === "completed" ? "Export complete"
    : props.phase === "failed" ? "Export failed"
      : props.phase === "cancelled" ? "Export cancelled"
        : props.phase === "exporting" ? "Exporting video"
          : "Export video";

  return (
    <div className="dialog-backdrop" role="presentation">
      <section ref={dialogRef} className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title" tabIndex={-1}>
        <div className={`export-status-icon ${props.phase}`}>
          {props.phase === "completed" ? <Check size={22} />
            : ["loading", "choosing-destination", "exporting"].includes(props.phase) ? <LoaderCircle className="spin" size={22} />
              : terminal ? <X size={22} /> : <Download size={21} />}
        </div>
        <h2 id="export-title">{title}</h2>

        {props.phase === "loading" && <p className="export-message">Loading formats...</p>}
        {props.phase === "configure" && props.profiles.length > 0 && props.settings && (
          <form className="export-config" onSubmit={(event) => { event.preventDefault(); props.onSubmit(); }}>
            <label htmlFor="export-format">Format</label>
            <select ref={formatRef} id="export-format" value={props.settings.profileId} onChange={(event) => props.onProfileChange(event.target.value)}>
              {props.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
            </select>
            <span className="export-field-label">Frame rate</span>
            <div className="export-cadence" role="group" aria-label="Frame rate">
              {(["preserve", "max-60"] as const).map((cadence) => (
                <button
                  key={cadence}
                  type="button"
                  className={props.settings?.cadence === cadence ? "active" : ""}
                  aria-pressed={props.settings?.cadence === cadence}
                  disabled={!props.selectedProfile?.supportedCadences.includes(cadence)}
                  onClick={() => props.onCadenceChange(cadence)}
                >{cadence === "preserve" ? "Preserve" : "Max 60 fps"}</button>
              ))}
            </div>
            {props.selectedProfile && (
              <div className="export-output-row">
                <span>.{props.selectedProfile.extension}</span>
                <span>{props.selectedProfile.supportsPlaybackIntent ? "Full-rate intent" : "No playback intent"}</span>
              </div>
            )}
            <div className="dialog-actions export-config-actions">
              <button type="button" className="secondary-button" onClick={props.onDismiss}>Cancel</button>
              <button type="submit" className="primary-button"><Download size={16} />Export...</button>
            </div>
          </form>
        )}
        {props.phase === "choosing-destination" && <p className="export-message">Choosing destination...</p>}
        {props.phase === "exporting" && <ExportProgress progress={props.progress} timeRemaining={props.timeRemaining} />}
        {props.error && <p className="dialog-error">{props.error}</p>}

        {props.phase === "configure" && props.profiles.length === 0 && (
          <div className="dialog-actions">
            <button className="secondary-button" onClick={props.onDismiss}>Dismiss</button>
            <button className="primary-button" onClick={props.onRetryProfiles}><RotateCcw size={16} />Retry</button>
          </div>
        )}
        {props.phase === "exporting" && <div className="dialog-actions"><button className="secondary-button" disabled={!props.canCancel} onClick={props.onCancel}>Cancel</button></div>}
        {terminal && (
          <div className="dialog-actions">
            {props.phase === "completed" && <button className="secondary-button" onClick={props.onReveal}><FolderSearch size={16} />Reveal in Finder</button>}
            <button className="secondary-button" onClick={props.onExportAnother}><RotateCcw size={16} />Export another</button>
            <button className="primary-button" onClick={props.onDismiss}>Done</button>
          </div>
        )}
      </section>
    </div>
  );
}
