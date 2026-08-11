export const EXPORT_ESTIMATE_WARMUP_MS = 2_000;
export const EXPORT_ESTIMATE_WINDOW_MS = 10_000;

export type ExportEstimateSample = {
  progress: number;
  timeMs: number;
};

export type ExportEstimateState = {
  samples: readonly ExportEstimateSample[];
};

export type ExportEstimateUpdate = {
  state: ExportEstimateState;
  remainingSeconds: number | null;
};

export function createExportEstimateState(): ExportEstimateState {
  return { samples: [] };
}

function estimateRemainingSeconds(samples: readonly ExportEstimateSample[]): number | null {
  if (samples.length < 2) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const elapsedSeconds = (last.timeMs - first.timeMs) / 1_000;
  const progressDelta = last.progress - first.progress;
  if (elapsedSeconds < EXPORT_ESTIMATE_WARMUP_MS / 1_000 || progressDelta <= 0) return null;
  const ratePerSecond = progressDelta / elapsedSeconds;
  const remainingSeconds = (1 - last.progress) / ratePerSecond;
  return Number.isFinite(remainingSeconds) && remainingSeconds > 0 ? remainingSeconds : null;
}

function trimSamples(samples: readonly ExportEstimateSample[], latestTimeMs: number) {
  const cutoff = latestTimeMs - EXPORT_ESTIMATE_WINDOW_MS;
  let baselineIndex = 0;
  while (
    baselineIndex + 1 < samples.length
    && samples[baselineIndex + 1].timeMs <= cutoff
  ) {
    baselineIndex += 1;
  }
  return samples.slice(baselineIndex);
}

export function updateExportEstimate(
  state: ExportEstimateState,
  progress: number,
  timeMs: number,
): ExportEstimateUpdate {
  const last = state.samples.at(-1);
  const valid = Number.isFinite(progress)
    && progress > 0
    && progress < 1
    && Number.isFinite(timeMs)
    && timeMs >= 0
    && (!last || (progress > last.progress && timeMs > last.timeMs));
  if (!valid) {
    return { state, remainingSeconds: estimateRemainingSeconds(state.samples) };
  }

  const samples = trimSamples([...state.samples, { progress, timeMs }], timeMs);
  const nextState = { samples };
  return { state: nextState, remainingSeconds: estimateRemainingSeconds(samples) };
}

function plural(value: number, unit: string) {
  return `${value} ${unit}${value === 1 ? "" : "s"}`;
}

export function formatExportTimeRemaining(
  progress: number,
  remainingSeconds: number | null,
): string {
  if (Number.isFinite(progress) && progress >= 1) return "Finishing export...";
  if (
    !Number.isFinite(progress)
    || progress < 0
    || remainingSeconds === null
    || !Number.isFinite(remainingSeconds)
    || remainingSeconds <= 0
  ) {
    return "Estimating time remaining...";
  }

  if (remainingSeconds < 60) {
    const seconds = Math.ceil(remainingSeconds / 5) * 5;
    return `About ${plural(seconds, "second")} remaining`;
  }

  const totalMinutes = Math.ceil(remainingSeconds / 60);
  if (totalMinutes <= 60) return `About ${plural(totalMinutes, "minute")} remaining`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const duration = minutes > 0
    ? `${plural(hours, "hour")} ${plural(minutes, "minute")}`
    : plural(hours, "hour");
  return `About ${duration} remaining`;
}
