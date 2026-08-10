import { useCallback, useEffect, useRef, useState } from "react";
import { persistentEditSnapshot } from "../domain/clips";
import type {
  AnnotationSettings,
  Clip,
  ExportProgress,
  LoadedProject,
  MediaDescriptor,
  ProjectInfo,
} from "../domain/types";
import type { MediaClient } from "../media/client";
import type { PreviewState } from "../media/previewController";
import { reducePreviewProgress } from "../media/previewController";

type SessionState = {
  media: MediaDescriptor | null;
  videoUrl: string | null;
  project: ProjectInfo | null;
  savedEditSnapshot: string | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  preview: PreviewState;
};

const initialState: SessionState = {
  media: null,
  videoUrl: null,
  project: null,
  savedEditSnapshot: null,
  loading: false,
  saving: false,
  error: null,
  preview: { status: "direct" },
};

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return error instanceof Error ? error.message : String(error);
}

export function useMediaSession(client: MediaClient) {
  const [state, setState] = useState<SessionState>(initialState);
  const stateRef = useRef(state);
  const savingRef = useRef(false);
  const earlyPreviewEvents = useRef(new Map<string, ExportProgress>());
  stateRef.current = state;

  useEffect(() => {
    let dispose: () => void = () => undefined;
    void client.onPreviewProgress((event) => {
      earlyPreviewEvents.current.set(event.exportId, event);
      const current = stateRef.current;
      if (current.preview.status !== "preparing" || current.preview.exportId !== event.exportId) return;
      if (event.status === "completed" && event.destination) {
        setState((value) => ({
          ...value,
          videoUrl: client.previewUrl(event.destination!),
          preview: { status: "proxy" },
          error: null,
        }));
        return;
      }
      setState((value) => ({ ...value, preview: reducePreviewProgress(value.preview, event) }));
    }).then((unlisten) => {
      dispose = unlisten;
    });
    return () => dispose();
  }, [client]);

  const chooseMedia = useCallback(async () => {
    setState((value) => ({ ...value, loading: true, error: null }));
    try {
      return await client.openMedia();
    } catch (error) {
      setState((value) => ({ ...value, error: errorMessage(error) }));
      return null;
    } finally {
      setState((value) => ({ ...value, loading: false }));
    }
  }, [client]);

  const chooseProject = useCallback(async () => {
    setState((value) => ({ ...value, loading: true, error: null }));
    try {
      return await client.openProject();
    } catch (error) {
      setState((value) => ({ ...value, error: errorMessage(error) }));
      return null;
    } finally {
      setState((value) => ({ ...value, loading: false }));
    }
  }, [client]);

  const installMedia = useCallback((media: MediaDescriptor) => {
    earlyPreviewEvents.current.clear();
    setState({
      media,
      videoUrl: client.previewUrl(media.previewPath),
      project: null,
      savedEditSnapshot: null,
      loading: false,
      saving: false,
      error: null,
      preview: { status: "direct" },
    });
  }, [client]);

  const installProject = useCallback((loaded: LoadedProject) => {
    earlyPreviewEvents.current.clear();
    setState({
      media: loaded.media,
      videoUrl: client.previewUrl(loaded.media.previewPath),
      project: loaded.project,
      savedEditSnapshot: persistentEditSnapshot(loaded.clips, loaded.annotation),
      loading: false,
      saving: false,
      error: null,
      preview: { status: "direct" },
    });
  }, [client]);

  const saveProject = useCallback(async (
    clips: Clip[],
    annotation: AnnotationSettings | null,
  ) => {
    const current = stateRef.current;
    if (!current.media || savingRef.current) return null;
    const mediaId = current.media.mediaId;
    const submittedClips = clips.map((clip) => ({ ...clip }));
    const submittedAnnotation = annotation ? { ...annotation } : null;
    const submittedSnapshot = persistentEditSnapshot(submittedClips, submittedAnnotation);
    savingRef.current = true;
    setState((value) => ({ ...value, saving: true, error: null }));
    try {
      const project = await client.saveProject(mediaId, submittedClips, submittedAnnotation);
      setState((value) => {
        if (value.media?.mediaId !== mediaId) return value;
        if (!project) return { ...value, saving: false };
        return {
          ...value,
          project,
          savedEditSnapshot: submittedSnapshot,
          saving: false,
          error: null,
        };
      });
      return project;
    } catch (error) {
      setState((value) => value.media?.mediaId === mediaId
        ? { ...value, saving: false, error: errorMessage(error) }
        : value);
      return null;
    } finally {
      savingRef.current = false;
    }
  }, [client]);

  const preparePreview = useCallback(async () => {
    const media = stateRef.current.media;
    const preview = stateRef.current.preview;
    if (!media || preview.status === "preparing" || preview.status === "proxy") return;
    try {
      const preparation = await client.preparePreview(media.mediaId);
      if (preparation.previewPath) {
        setState((value) => ({
          ...value,
          videoUrl: client.previewUrl(preparation.previewPath!),
          preview: { status: "proxy" },
        }));
      } else if (preparation.exportId) {
        const queued = earlyPreviewEvents.current.get(preparation.exportId);
        if (queued?.status === "completed" && queued.destination) {
          setState((value) => ({
            ...value,
            videoUrl: client.previewUrl(queued.destination!),
            preview: { status: "proxy" },
          }));
        } else if (queued?.status === "failed" || queued?.status === "cancelled") {
          setState((value) => ({
            ...value,
            preview: {
              status: "failed",
              message: queued.error ?? "Preview preparation cancelled.",
            },
          }));
        } else {
          setState((value) => ({
            ...value,
            preview: {
              status: "preparing",
              exportId: preparation.exportId!,
              progress: queued?.progress ?? 0,
            },
          }));
        }
      }
    } catch (error) {
      setState((value) => ({
        ...value,
        preview: { status: "failed", message: errorMessage(error) },
      }));
    }
  }, [client]);

  const cancelPreview = useCallback(async () => {
    const preview = stateRef.current.preview;
    if (preview.status === "preparing") await client.cancelExport(preview.exportId);
  }, [client]);

  const dismissError = useCallback(() => {
    setState((value) => ({ ...value, error: null }));
  }, []);

  const reportError = useCallback((error: unknown) => {
    setState((value) => ({ ...value, error: errorMessage(error) }));
  }, []);

  return {
    ...state,
    chooseMedia,
    chooseProject,
    installMedia,
    installProject,
    saveProject,
    preparePreview,
    cancelPreview,
    dismissError,
    reportError,
  };
}
