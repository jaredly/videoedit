import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, FolderOpen } from "lucide-react";
import { hasEdits, selectedClip } from "./domain/clips";
import { outputToSource } from "./domain/time";
import { EditToolbar } from "./components/EditToolbar";
import { ClipSpeedDialog } from "./components/ClipSpeedDialog";
import { EditorToolbar } from "./components/EditorToolbar";
import { ExportDialog } from "./components/ExportDialog";
import { Timeline } from "./components/Timeline";
import { TransportControls } from "./components/TransportControls";
import { VideoPreview } from "./components/VideoPreview";
import { useEditedPlayback } from "./hooks/useEditedPlayback";
import { useEditorState } from "./hooks/useEditorState";
import { useExport } from "./hooks/useExport";
import { useMediaSession } from "./hooks/useMediaSession";
import { defaultMediaClient, type MediaClient } from "./media/client";

export default function App({ client = defaultMediaClient }: { client?: MediaClient }) {
  const session = useMediaSession(client);
  const editor = useEditorState(session.media?.durationUs ?? null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playback = useEditedPlayback(videoRef, editor.state?.clips ?? []);
  const exporting = useExport(client);
  const [speedDialogClipId, setSpeedDialogClipId] = useState<string | null>(null);
  const speedDialogTrigger = useRef<HTMLButtonElement | null>(null);
  const selected = editor.state ? selectedClip(editor.state) : null;
  const speedDialogClip = editor.state?.clips.find((clip) => clip.id === speedDialogClipId) ?? null;
  const mappedPlayhead = editor.state ? outputToSource(editor.state.clips, playback.playheadUs) : null;
  const canSplit = Boolean(
    selected &&
    mappedPlayhead?.clip.id === selected.id &&
    mappedPlayhead.sourceTimeUs > selected.sourceStartUs &&
    mappedPlayhead.sourceTimeUs < selected.sourceEndUs,
  );

  const open = useCallback(async () => {
    if (editor.state && hasEdits(editor.state) && !window.confirm("Discard the current edits and open another video?")) return;
    await session.open();
  }, [editor.state, session]);

  const split = useCallback(() => {
    if (mappedPlayhead) editor.split(mappedPlayhead.sourceTimeUs);
  }, [editor, mappedPlayhead]);

  const dismissSpeedDialog = useCallback(() => {
    const trigger = speedDialogTrigger.current;
    setSpeedDialogClipId(null);
    window.setTimeout(() => {
      if (trigger?.isConnected) trigger.focus();
    }, 0);
  }, []);

  const editClipSpeed = useCallback((clipId: string, trigger: HTMLButtonElement) => {
    editor.select(clipId);
    speedDialogTrigger.current = trigger;
    setSpeedDialogClipId(clipId);
  }, [editor]);

  const applyClipSpeed = useCallback((speed: number) => {
    if (speedDialogClipId) editor.setSpeedForClip(speedDialogClipId, speed);
    dismissSpeedDialog();
  }, [dismissSpeedDialog, editor, speedDialogClipId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (speedDialogClipId) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable='true']")) return;
      if (event.code === "Space") {
        event.preventDefault();
        void playback.toggle();
      } else if (event.key.toLowerCase() === "s" && !event.metaKey) {
        event.preventDefault();
        split();
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        editor.remove();
      } else if (event.metaKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) editor.redo(); else editor.undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editor, playback, speedDialogClipId, split]);

  useEffect(() => {
    if (speedDialogClipId && !speedDialogClip) dismissSpeedDialog();
  }, [dismissSpeedDialog, speedDialogClip, speedDialogClipId]);

  const sourceSummary = useMemo(() => {
    if (!session.media) return null;
    return `${session.media.width} x ${session.media.height} | ${session.media.hasAudio ? "Audio" : "No audio"}`;
  }, [session.media]);

  return (
    <main className="app-shell">
      <EditorToolbar
        fileName={session.media?.name}
        loading={session.loading}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        canExport={Boolean(session.media && editor.state?.clips.length && exporting.status !== "exporting")}
        onOpen={() => void open()}
        onUndo={editor.undo}
        onRedo={editor.redo}
        onExport={() => { if (session.media && editor.state) void exporting.start(session.media.mediaId, editor.state.clips); }}
      />

      {!session.media || !editor.state || !session.videoUrl ? (
        <section className="empty-state" aria-label="Empty editor">
          <div className="empty-icon"><Clapperboard size={34} /></div>
          <h1>No video open</h1>
          <p>{session.error ?? "Open an MP4 or MOV to begin."}</p>
          <button className="primary-button large" onClick={() => void open()} disabled={session.loading}>
            <FolderOpen size={18} /> {session.loading ? "Opening" : "Open video"}
          </button>
        </section>
      ) : (
        <div className="editor-workspace">
          <div className="preview-column">
            <VideoPreview
              videoRef={videoRef}
              src={session.videoUrl}
              mediaWidth={session.media.width}
              mediaHeight={session.media.height}
              preview={session.preview}
              onDecodeError={() => void session.preparePreview()}
              onCancelPreview={() => void session.cancelPreview()}
            />
            <div className="media-strip"><span>{sourceSummary}</span><span>{editor.state.clips.length} clip{editor.state.clips.length === 1 ? "" : "s"}</span></div>
            <TransportControls
              playing={playback.playing}
              currentUs={playback.playheadUs}
              durationUs={playback.durationUs}
              disabled={editor.state.clips.length === 0}
              onToggle={() => void playback.toggle()}
              onVolume={(volume) => { if (videoRef.current) videoRef.current.volume = volume; }}
            />
          </div>
          <section className="timeline-panel" aria-label="Editor timeline">
            <EditToolbar
              canSplit={canSplit}
              canDelete={Boolean(selected)}
              speed={selected?.speed ?? null}
              onSplit={split}
              onDelete={editor.remove}
              onSpeed={editor.setSpeed}
            />
            <Timeline
              state={editor.state}
              playheadUs={playback.playheadUs}
              onSeek={playback.seek}
              onSelect={editor.select}
              onEdit={editClipSpeed}
            />
          </section>
        </div>
      )}

      <ExportDialog
        status={exporting.status}
        progress={exporting.progress}
        error={exporting.error}
        onCancel={() => void exporting.cancel()}
        onReveal={() => void exporting.reveal()}
        onDismiss={exporting.dismiss}
      />
      {speedDialogClip && (
        <ClipSpeedDialog
          key={speedDialogClip.id}
          clip={speedDialogClip}
          onApply={applyClipSpeed}
          onDismiss={dismissSpeedDialog}
        />
      )}
    </main>
  );
}
