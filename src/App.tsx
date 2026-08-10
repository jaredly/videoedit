import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, FolderOpen } from "lucide-react";
import { hasEdits, persistentClipSnapshot, selectedClip } from "./domain/clips";
import { outputToSource } from "./domain/time";
import { EditToolbar } from "./components/EditToolbar";
import { ClipSpeedDialog } from "./components/ClipSpeedDialog";
import { EditorToolbar } from "./components/EditorToolbar";
import { ExportDialog } from "./components/ExportDialog";
import { ProjectErrorDialog } from "./components/ProjectErrorDialog";
import { Timeline } from "./components/Timeline";
import { MAX_TIMELINE_ZOOM, MIN_TIMELINE_ZOOM } from "./components/timelineGeometry";
import { TransportControls } from "./components/TransportControls";
import { VideoPreview } from "./components/VideoPreview";
import { useEditedPlayback } from "./hooks/useEditedPlayback";
import { useEditorState } from "./hooks/useEditorState";
import { useExport } from "./hooks/useExport";
import { useMediaSession } from "./hooks/useMediaSession";
import { defaultMediaClient, type MediaClient } from "./media/client";

export default function App({ client = defaultMediaClient }: { client?: MediaClient }) {
  const session = useMediaSession(client);
  const editor = useEditorState();
  const videoRef = useRef<HTMLVideoElement>(null);
  const playback = useEditedPlayback(videoRef, editor.state?.clips ?? [], session.media?.mediaId ?? null);
  const exporting = useExport(client);
  const [timelineZoom, setTimelineZoom] = useState(MIN_TIMELINE_ZOOM);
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
  const dirty = Boolean(editor.state && (
    session.savedClipSnapshot === null
      ? hasEdits(editor.state)
      : persistentClipSnapshot(editor.state.clips) !== session.savedClipSnapshot
  ));

  const updateTimelineZoom = useCallback((requestedZoom: number) => {
    setTimelineZoom((current) => {
      if (!Number.isFinite(requestedZoom)) return current;
      return Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, Math.round(requestedZoom)));
    });
  }, []);

  const confirmReplacement = useCallback(() => (
    !dirty || window.confirm("Discard unsaved changes and open another file?")
  ), [dirty]);

  const openVideo = useCallback(async () => {
    if (!confirmReplacement()) return;
    const media = await session.chooseMedia();
    if (!media) return;
    editor.start(media.mediaId, media.durationUs);
    session.installMedia(media);
  }, [confirmReplacement, editor, session]);

  const openProject = useCallback(async () => {
    if (!confirmReplacement()) return;
    const loaded = await session.chooseProject();
    if (!loaded) return;
    try {
      editor.restore(loaded.media.mediaId, loaded.media.durationUs, loaded.clips);
      session.installProject(loaded);
    } catch (error) {
      session.reportError(error);
    }
  }, [confirmReplacement, editor, session]);

  const saveProject = useCallback(async () => {
    if (!editor.state) return;
    await session.saveProject(editor.state.clips);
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
      const target = event.target;
      if (target instanceof Element && target.matches("input, textarea, select, [contenteditable='true']")) return;
      if (event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveProject();
      } else if (event.code === "Space") {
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
  }, [editor, playback, saveProject, speedDialogClipId, split]);

  useEffect(() => {
    if (speedDialogClipId && !speedDialogClip) dismissSpeedDialog();
  }, [dismissSpeedDialog, speedDialogClip, speedDialogClipId]);

  useEffect(() => {
    setTimelineZoom(MIN_TIMELINE_ZOOM);
  }, [session.media?.mediaId]);

  const sourceSummary = useMemo(() => {
    if (!session.media) return null;
    return `${session.media.width} x ${session.media.height} | ${session.media.hasAudio ? "Audio" : "No audio"}`;
  }, [session.media]);

  return (
    <main className="app-shell">
      <EditorToolbar
        sourceName={session.media?.name}
        projectName={session.project?.name}
        dirty={dirty}
        loading={session.loading}
        saving={session.saving}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        canSave={Boolean(session.media && editor.state)}
        canExport={Boolean(session.media && editor.state?.clips.length && exporting.status !== "exporting")}
        onOpenVideo={() => void openVideo()}
        onOpenProject={() => void openProject()}
        onSave={() => void saveProject()}
        onUndo={editor.undo}
        onRedo={editor.redo}
        onExport={() => { if (session.media && editor.state) void exporting.start(session.media.mediaId, editor.state.clips); }}
      />

      {!session.media || !editor.state || !session.videoUrl ? (
        <section className="empty-state" aria-label="Empty editor">
          <div className="empty-icon"><Clapperboard size={34} /></div>
          <h1>No video open</h1>
          <p>{session.error ?? "Open an MP4 or MOV to begin."}</p>
          <button className="primary-button large" onClick={() => void openVideo()} disabled={session.loading || session.saving}>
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
              timelineZoom={timelineZoom}
              onSplit={split}
              onDelete={editor.remove}
              onSpeed={editor.setSpeed}
              onTimelineZoom={updateTimelineZoom}
            />
            <Timeline
              state={editor.state}
              playheadUs={playback.playheadUs}
              zoom={timelineZoom}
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
      {session.media && session.error && (
        <ProjectErrorDialog message={session.error} onDismiss={session.dismissError} />
      )}
    </main>
  );
}
