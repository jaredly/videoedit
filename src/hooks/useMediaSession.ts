import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaDescriptor } from "../domain/types";
import type { ExportProgress } from "../domain/types";
import type { MediaClient } from "../media/client";
import type { PreviewState } from "../media/previewController";
import { reducePreviewProgress } from "../media/previewController";

type SessionState = {
  media: MediaDescriptor | null;
  videoUrl: string | null;
  loading: boolean;
  error: string | null;
  preview: PreviewState;
};

const initialState: SessionState = {
  media: null,
  videoUrl: null,
  loading: false,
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

  const open = useCallback(async () => {
    setState((value) => ({ ...value, loading: true, error: null }));
    try {
      const media = await client.openMedia();
      if (!media) {
        setState((value) => ({ ...value, loading: false }));
        return null;
      }
      setState({
        media,
        videoUrl: client.previewUrl(media.previewPath),
        loading: false,
        error: null,
        preview: { status: "direct" },
      });
      return media;
    } catch (error) {
      setState((value) => ({ ...value, loading: false, error: errorMessage(error) }));
      return null;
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

  return { ...state, open, preparePreview, cancelPreview };
}
