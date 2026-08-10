import { FolderOpen, Redo2, Save, Undo2 } from "lucide-react";

type Props = {
  fileName?: string;
  loading: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canExport: boolean;
  onOpen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
};

export function EditorToolbar(props: Props) {
  return (
    <header className="app-bar">
      <div className="brand-mark" aria-hidden="true"><span /></div>
      <strong className="brand-name">VideoEdit</strong>
      <div className="toolbar-divider" />
      <button className="toolbar-button with-label" onClick={props.onOpen} disabled={props.loading} title="Open video">
        <FolderOpen size={17} /> <span>{props.loading ? "Opening" : "Open"}</span>
      </button>
      <button className="toolbar-button" onClick={props.onUndo} disabled={!props.canUndo} title="Undo" aria-label="Undo">
        <Undo2 size={17} />
      </button>
      <button className="toolbar-button" onClick={props.onRedo} disabled={!props.canRedo} title="Redo" aria-label="Redo">
        <Redo2 size={17} />
      </button>
      <div className="file-title" title={props.fileName}>{props.fileName ?? "No video open"}</div>
      <button className="primary-button" onClick={props.onExport} disabled={!props.canExport}>
        <Save size={17} /> <span>Export</span>
      </button>
    </header>
  );
}
