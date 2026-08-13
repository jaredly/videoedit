import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AnnotationSettings,
  Clip,
  ExportCadence,
  ExportPhase,
  ExportProfile,
  ExportProfileCatalog,
  ExportProgress,
  ExportSettings,
} from "../domain/types";
import type { MediaClient } from "../media/client";
import {
  createExportEstimateState,
  formatExportTimeRemaining,
  updateExportEstimate,
} from "./exportEstimate";

type ExportSnapshot = {
  mediaId: string;
  clips: Clip[];
  annotation: AnnotationSettings | null;
};

function validateCatalog(catalog: ExportProfileCatalog): void {
  if (catalog.profiles.length === 0) throw new Error("No export formats are available.");
  if (new Set(catalog.profiles.map(({ id }) => id)).size !== catalog.profiles.length) {
    throw new Error("The export format catalog contains duplicate IDs.");
  }
  const recommended = catalog.profiles.find(({ id }) => id === catalog.recommendedSettings.profileId);
  if (!recommended || !recommended.supportedCadences.includes(catalog.recommendedSettings.cadence)) {
    throw new Error("The recommended export format is unavailable.");
  }
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useExport(client: MediaClient) {
  const [phase, setPhase] = useState<ExportPhase>("closed");
  const [profiles, setProfiles] = useState<ExportProfile[]>([]);
  const [settings, setSettings] = useState<ExportSettings | null>(null);
  const [progress, setProgress] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(() => formatExportTimeRemaining(0, null));
  const [error, setError] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [canCancel, setCanCancel] = useState(false);
  const exportId = useRef<string | null>(null);
  const pendingEvent = useRef<ExportProgress | null>(null);
  const submitting = useRef(false);
  const estimate = useRef(createExportEstimateState());
  const snapshot = useRef<ExportSnapshot | null>(null);
  const requestIdentity = useRef(0);
  const lastMediaId = useRef<string | null>(null);

  const resetJob = useCallback(() => {
    exportId.current = null;
    pendingEvent.current = null;
    setCanCancel(false);
    estimate.current = createExportEstimateState();
    setProgress(0);
    setTimeRemaining(formatExportTimeRemaining(0, null));
    setDestination(null);
    setError(null);
  }, []);

  const applyEvent = useCallback((event: ExportProgress) => {
    if (event.status === "exporting") {
      const update = updateExportEstimate(estimate.current, event.progress, performance.now());
      estimate.current = update.state;
      setTimeRemaining(formatExportTimeRemaining(event.progress, update.remainingSeconds));
    } else {
      estimate.current = createExportEstimateState();
      setCanCancel(false);
      setTimeRemaining(formatExportTimeRemaining(0, null));
    }
    setProgress((current) => Math.max(current, event.progress));
    setPhase(event.status);
    if (event.destination) {
      setDestination(event.destination);
      if (event.status === "completed") {
        void client.notifyExportComplete(event.destination).catch(() => undefined);
      }
    }
    if (event.error) setError(event.error);
  }, [client]);

  useEffect(() => {
    let dispose: () => void = () => undefined;
    let disposed = false;
    void client.onExportProgress((event: ExportProgress) => {
      if (!exportId.current) {
        if (submitting.current) pendingEvent.current = event;
        return;
      }
      if (event.exportId === exportId.current) applyEvent(event);
    }).then((unlisten) => {
      if (disposed) unlisten(); else dispose = unlisten;
    });
    return () => { disposed = true; dispose(); };
  }, [applyEvent, client]);

  const loadProfiles = useCallback(async (identity: number, mediaId: string) => {
    try {
      const catalog = await client.listExportProfiles(mediaId);
      if (identity !== requestIdentity.current) return;
      validateCatalog(catalog);
      setProfiles(catalog.profiles);
      setSettings((current) => {
        const retained = lastMediaId.current === mediaId
          ? catalog.profiles.find(({ id }) => id === current?.profileId)
          : undefined;
        if (retained && current && retained.supportedCadences.includes(current.cadence)) return current;
        return catalog.recommendedSettings;
      });
      lastMediaId.current = mediaId;
      setError(null);
      setPhase("configure");
    } catch (reason) {
      if (identity !== requestIdentity.current) return;
      setProfiles([]);
      setError(errorMessage(reason));
      setPhase("configure");
    }
  }, [client]);

  const open = useCallback((mediaId: string, clips: Clip[], annotation: AnnotationSettings | null) => {
    const identity = ++requestIdentity.current;
    snapshot.current = {
      mediaId,
      clips: clips.map((clip) => ({ ...clip })),
      annotation: annotation ? { ...annotation } : null,
    };
    resetJob();
    setPhase("loading");
    void loadProfiles(identity, mediaId);
  }, [loadProfiles, resetJob]);

  const retryProfiles = useCallback(() => {
    if (!snapshot.current) return;
    const identity = ++requestIdentity.current;
    setError(null);
    setPhase("loading");
    void loadProfiles(identity, snapshot.current.mediaId);
  }, [loadProfiles]);

  const selectProfile = useCallback((profileId: string) => {
    const profile = profiles.find(({ id }) => id === profileId);
    if (!profile) return;
    setSettings((current) => ({
      profileId,
      cadence: current && profile.supportedCadences.includes(current.cadence)
        ? current.cadence
        : profile.supportedCadences[0],
    }));
  }, [profiles]);

  const selectCadence = useCallback((cadence: ExportCadence) => {
    setSettings((current) => current ? { ...current, cadence } : null);
  }, []);

  const submit = useCallback(async () => {
    if (submitting.current) return;
    const submitted = snapshot.current;
    const submittedSettings = settings ? { ...settings } : null;
    const profile = profiles.find(({ id }) => id === submittedSettings?.profileId);
    if (!submitted || !submittedSettings || !profile?.supportedCadences.includes(submittedSettings.cadence)) return;
    submitting.current = true;
    const identity = ++requestIdentity.current;
    setError(null);
    setPhase("choosing-destination");
    try {
      const path = await client.chooseExportPath(submitted.mediaId, submittedSettings);
      if (identity !== requestIdentity.current) return;
      if (!path) {
        submitting.current = false;
        setPhase("configure");
        return;
      }
      resetJob();
      setPhase("exporting");
      const started = await client.startExport(
        submitted.mediaId,
        submitted.clips,
        submitted.annotation,
        path,
        submittedSettings,
      );
      if (identity !== requestIdentity.current) return;
      exportId.current = started.exportId;
      submitting.current = false;
      setCanCancel(true);
      const earlyEvent = pendingEvent.current;
      pendingEvent.current = null;
      if (earlyEvent?.exportId === started.exportId) applyEvent(earlyEvent);
    } catch (reason) {
      if (identity !== requestIdentity.current) return;
      exportId.current = null;
      submitting.current = false;
      setPhase("failed");
      setError(errorMessage(reason));
    }
  }, [applyEvent, client, profiles, resetJob, settings]);

  const cancel = useCallback(async () => {
    if (exportId.current) await client.cancelExport(exportId.current);
  }, [client]);

  const reveal = useCallback(async () => {
    if (destination) await client.reveal(destination);
  }, [client, destination]);

  const dismiss = useCallback(() => {
    if (phase === "exporting") return;
    ++requestIdentity.current;
    submitting.current = false;
    exportId.current = null;
    snapshot.current = null;
    setPhase("closed");
  }, [phase]);

  const exportAnother = useCallback(() => {
    resetJob();
    setPhase("configure");
  }, [resetJob]);

  return {
    phase,
    profiles,
    settings,
    selectedProfile: profiles.find(({ id }) => id === settings?.profileId) ?? null,
    progress,
    timeRemaining,
    error,
    destination,
    canCancel,
    open,
    retryProfiles,
    selectProfile,
    selectCadence,
    submit,
    cancel,
    reveal,
    dismiss,
    exportAnother,
  };
}
