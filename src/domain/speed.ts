import type { Speed } from "./types";

export const SPEED_PRESETS = [1, 2, 4] as const;
export const MIN_SPEED = 1;
export const MAX_SPEED = 128;
export const SPEED_STEP = 0.01;
export const MAX_AUDIO_SPEED = 8;

const SPEED_SCALE = 1 / SPEED_STEP;
const SPEED_EPSILON = 1e-8;

export function isValidSpeed(value: number): value is Speed {
  if (!Number.isFinite(value) || value < MIN_SPEED || value > MAX_SPEED) return false;
  const scaled = value * SPEED_SCALE;
  return Math.abs(scaled - Math.round(scaled)) < SPEED_EPSILON;
}

export function canonicalizeSpeed(value: number): Speed | null {
  if (!isValidSpeed(value)) return null;
  return Math.round(value * SPEED_SCALE) / SPEED_SCALE;
}

export function formatSpeed(value: Speed): string {
  return value.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}
