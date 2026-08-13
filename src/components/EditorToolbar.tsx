import {
  Captions,
  Download,
  FileVideo,
  FolderOpen,
  LoaderCircle,
  Redo2,
  Save,
  Undo2,
} from "lucide-react";

type Props = {
  sourceName?: string;
  projectName?: string;
  dirty: boolean;
  loading: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canSave: boolean;
  canAnnotate: boolean;
  hasAnnotation: boolean;
  canExport: boolean;
  locked: boolean;
  onOpenVideo: () => void;
  onOpenProject: () => void;
  onSave: () => void;
  onAnnotation: (trigger: HTMLButtonElement) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: (trigger: HTMLButtonElement) => void;
};

export function EditorToolbar(props: Props) {
  const title = props.projectName
    ? `${props.projectName}${props.dirty ? " *" : ""} / ${props.sourceName ?? "Unknown source"}`
    : `${props.sourceName ?? "No video open"}${props.dirty ? " *" : ""}`;
  const busy = props.loading || props.saving;
  return (
    <header className="app-bar">
      <div className="brand-mark" aria-hidden="true"><span /></div>
      <strong className="brand-name">VideoEdit</strong>
      <div className="toolbar-divider" />
      <button
        className="toolbar-button with-label"
        onClick={props.onOpenVideo}
        disabled={busy || props.locked}
        title="Open video"
      >
        <FileVideo size={17} /> <span>{props.loading ? "Opening" : "Open"}</span>
      </button>
      <button
        className="toolbar-button"
        onClick={props.onOpenProject}
        disabled={busy || props.locked}
        title="Open project"
        aria-label="Open project"
      >
        <FolderOpen size={17} />
      </button>
      <button
        className="toolbar-button"
        onClick={props.onSave}
        disabled={!props.canSave || busy || props.locked}
        title={props.saving ? "Saving project" : "Save project"}
        aria-label="Save project"
      >
        {props.saving ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}
      </button>
      <div className="toolbar-divider" />
      <button className="toolbar-button" onClick={props.onUndo} disabled={!props.canUndo || props.locked} title="Undo" aria-label="Undo">
        <Undo2 size={17} />
      </button>
      <button className="toolbar-button" onClick={props.onRedo} disabled={!props.canRedo || props.locked} title="Redo" aria-label="Redo">
        <Redo2 size={17} />
      </button>
      <button
        className={`toolbar-button${props.hasAnnotation ? " active" : ""}`}
        onClick={(event) => props.onAnnotation(event.currentTarget)}
        disabled={!props.canAnnotate || props.locked}
        title={props.hasAnnotation ? "Edit annotation" : "Add annotation"}
        aria-label={props.hasAnnotation ? "Edit annotation" : "Add annotation"}
        aria-pressed={props.hasAnnotation}
      >
        <Captions size={17} />
      </button>
      <div className="file-title" title={title}>{title}</div>
      <button className="primary-button" onClick={(event) => props.onExport(event.currentTarget)} disabled={!props.canExport || props.locked}>
        <Download size={17} /> <span>Export</span>
      </button>
    </header>
  );
}
