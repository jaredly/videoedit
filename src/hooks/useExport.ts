import { useCallback, useEffect, useRef, useState } from "react";
import type { AnnotationSettings, Clip, ExportProgress, ExportStatus } from "../domain/types";
import type { MediaClient } from "../media/client";
import {
  createExportEstimateState,
  formatExportTimeRemaining,
  updateExportEstimate,
} from "./exportEstimate";

export function useExport(client: MediaClient) {
  const [status, setStatus] = useState<ExportStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(() => formatExportTimeRemaining(0, null));
  const [error, setError] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const exportId = useRef<string | null>(null);
  const estimate = useRef(createExportEstimateState());

  const resetEstimate = useCallback(() => {
    estimate.current = createExportEstimateState();
    setTimeRemaining((current) => {
      const reset = formatExportTimeRemaining(0, null);
      return current === reset ? current : reset;
    });
  }, []);

  useEffect(() => {
    let dispose: () => void = () => undefined;
    void client.onExportProgress((event: ExportProgress) => {
      if (exportId.current && event.exportId !== exportId.current) return;
      exportId.current = event.exportId;
      if (event.status === "exporting") {
        const update = updateExportEstimate(estimate.current, event.progress, performance.now());
        estimate.current = update.state;
        const label = formatExportTimeRemaining(event.progress, update.remainingSeconds);
        setTimeRemaining((current) => current === label ? current : label);
      } else {
        resetEstimate();
      }
      setProgress((current) => Math.max(current, event.progress));
      setStatus(event.status);
      if (event.destination) {
        setDestination(event.destination);
        if (event.status === "completed") {
          void client.notifyExportComplete(event.destination).catch(() => undefined);
        }
      }
      if (event.error) setError(event.error);
    }).then((unlisten) => {
      dispose = unlisten;
    });
    return () => dispose();
  }, [client, resetEstimate]);

  const start = useCallback(async (
    mediaId: string,
    clips: Clip[],
    annotation: AnnotationSettings | null,
  ) => {
    const submittedClips = clips.map((clip) => ({ ...clip }));
    const submittedAnnotation = annotation ? { ...annotation } : null;
    try {
      const path = await client.chooseExportPath(mediaId);
      if (!path) return;
      exportId.current = null;
      resetEstimate();
      setStatus("exporting");
      setProgress(0);
      setError(null);
      setDestination(null);
      const started = await client.startExport(mediaId, submittedClips, submittedAnnotation, path);
      exportId.current = started.exportId;
    } catch (reason) {
      exportId.current = null;
      resetEstimate();
      setStatus("failed");
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [client, resetEstimate]);

  const cancel = useCallback(async () => {
    if (exportId.current) await client.cancelExport(exportId.current);
  }, [client]);

  const reveal = useCallback(async () => {
    if (destination) await client.reveal(destination);
  }, [client, destination]);

  const dismiss = useCallback(() => {
    if (status !== "exporting") {
      exportId.current = null;
      resetEstimate();
      setStatus("idle");
    }
  }, [resetEstimate, status]);

  return {
    status,
    progress,
    timeRemaining,
    error,
    destination,
    start,
    cancel,
    reveal,
    dismiss,
  };
}
