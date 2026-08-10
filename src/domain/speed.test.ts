import { describe, expect, it } from "vitest";
import {
  MAX_SPEED,
  MIN_SPEED,
  SPEED_STEP,
  canonicalizeSpeed,
  formatSpeed,
  isValidSpeed,
} from "./speed";

describe("speed multiplier", () => {
  it("accepts the configured range in hundredth increments", () => {
    expect({ MIN_SPEED, MAX_SPEED, SPEED_STEP }).toEqual({
      MIN_SPEED: 1,
      MAX_SPEED: 15,
      SPEED_STEP: 0.01,
    });
    for (const speed of [1, 1.01, 1.25, 4, 15]) {
      expect(isValidSpeed(speed)).toBe(true);
      expect(canonicalizeSpeed(speed)).toBe(speed);
    }
  });

  it("rejects non-finite, out-of-range, and over-precision values", () => {
    for (const speed of [NaN, Infinity, -Infinity, 0.99, 15.01, 1.001, 1.234]) {
      expect(isValidSpeed(speed)).toBe(false);
      expect(canonicalizeSpeed(speed)).toBeNull();
    }
  });

  it("canonicalizes floating-point noise and formats without trailing zeroes", () => {
    expect(canonicalizeSpeed(1.2500000000000002)).toBe(1.25);
    expect(formatSpeed(1)).toBe("1");
    expect(formatSpeed(1.5)).toBe("1.5");
    expect(formatSpeed(1.25)).toBe("1.25");
    expect(formatSpeed(15)).toBe("15");
  });
});
