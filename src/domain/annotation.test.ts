import { describe, expect, it } from "vitest";
import {
  ANNOTATION_POSITIONS,
  annotationLayout,
  buildAnnotationCues,
  canonicalizeAnnotationSettings,
  defaultAnnotationSettings,
  formatRetainedTime,
} from "./annotation";
import type { AnnotationSettings, Clip } from "./types";

const settings: AnnotationSettings = {
  fontFamily: "Helvetica",
  fontSizePx: 48,
  color: "#ffffff",
  bold: true,
  position: "bottom-right",
  marginPx: 128,
};

describe("annotation settings", () => {
  it("creates resolution-relative defaults and canonicalizes values", () => {
    expect(defaultAnnotationSettings(1920, 1080)).toEqual({
      fontFamily: "Helvetica",
      fontSizePx: 60,
      color: "#ffffff",
      bold: true,
      position: "bottom-right",
      marginPx: 43,
    });
    expect(canonicalizeAnnotationSettings(
      { ...settings, fontFamily: " Helvetica ", color: "#AABBCC" },
      1920,
      1080,
      [{ family: "Helvetica", supportsBold: true }],
    )).toEqual({ settings: { ...settings, color: "#aabbcc" }, error: null });
  });

  it("rejects invalid dimensions, fields, missing fonts, and unsupported bold", () => {
    expect(canonicalizeAnnotationSettings({ ...settings, fontSizePx: 7 }).error).toContain("8");
    expect(canonicalizeAnnotationSettings({ ...settings, color: "white" }).error).toContain("color");
    expect(canonicalizeAnnotationSettings({ ...settings, marginPx: 541 }, 1920, 1080).error)
      .toContain("too large");
    expect(canonicalizeAnnotationSettings(settings, 1920, 1080, []).error).toContain("not installed");
    expect(canonicalizeAnnotationSettings(settings, 1920, 1080, [
      { family: "Helvetica", supportsBold: false },
    ]).error).toContain("bold face");
  });

  it("maps all positions and only applies margin on relevant axes", () => {
    expect(ANNOTATION_POSITIONS).toHaveLength(9);
    for (const position of ANNOTATION_POSITIONS) {
      const landscape = annotationLayout(position, 12);
      const portrait = annotationLayout(position, 7);
      expect(landscape.paddingTop).toBe(position.startsWith("top") ? 12 : 0);
      expect(landscape.paddingRight).toBe(position.includes("right") ? 12 : 0);
      expect(landscape.paddingBottom).toBe(position.startsWith("bottom") ? 12 : 0);
      expect(landscape.paddingLeft).toBe(position.includes("left") ? 12 : 0);
      expect(Math.max(
        portrait.paddingTop,
        portrait.paddingRight,
        portrait.paddingBottom,
        portrait.paddingLeft,
      )).toBe(position === "center" ? 0 : 7);
    }
    expect(annotationLayout("top-left", 12)).toMatchObject({
      alignItems: "start",
      justifyItems: "start",
      paddingTop: 12,
      paddingLeft: 12,
      paddingRight: 0,
      paddingBottom: 0,
    });
    expect(annotationLayout("right-center", 12)).toMatchObject({
      alignItems: "center",
      justifyItems: "end",
      paddingRight: 12,
      paddingTop: 0,
      paddingBottom: 0,
    });
    expect(annotationLayout("center", 12)).toMatchObject({
      alignItems: "center",
      justifyItems: "center",
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });
  });

  it("accepts inclusive numeric boundaries and rejects values just outside them", () => {
    for (const fontSizePx of [8, 512]) {
      expect(canonicalizeAnnotationSettings({ ...settings, fontSizePx }).error).toBeNull();
    }
    for (const fontSizePx of [7, 513, 8.5]) {
      expect(canonicalizeAnnotationSettings({ ...settings, fontSizePx }).error).not.toBeNull();
    }
    expect(canonicalizeAnnotationSettings({ ...settings, marginPx: 0 }, 320, 180).error).toBeNull();
    expect(canonicalizeAnnotationSettings({ ...settings, marginPx: 90 }, 320, 180).error).toBeNull();
    expect(canonicalizeAnnotationSettings({ ...settings, marginPx: 91 }, 320, 180).error)
      .not.toBeNull();
    expect(canonicalizeAnnotationSettings({ ...settings, fontFamily: "" }).error).not.toBeNull();
    expect(canonicalizeAnnotationSettings({ ...settings, fontFamily: "a".repeat(161) }).error)
      .not.toBeNull();
  });
});

describe("annotation labels and cues", () => {
  it("formats minute, hour, and expanding-hour timestamps", () => {
    expect(formatRetainedTime(59_999_999)).toBe("00:59");
    expect(formatRetainedTime(60_000_000)).toBe("01:00");
    expect(formatRetainedTime(3_600_000_000)).toBe("1:00:00");
    expect(formatRetainedTime(360_061_000_000)).toBe("100:01:01");
  });

  it("builds exact cues across a deletion and fractional speed", () => {
    const clips: Clip[] = [
      { id: "first", sourceStartUs: 0, sourceEndUs: 2_500_000, speed: 1 },
      { id: "last", sourceStartUs: 10_000_000, sourceEndUs: 13_000_000, speed: 2 },
    ];
    expect(buildAnnotationCues(clips)).toEqual([
      { outputTimeUs: 0, label: "1x | 00:00" },
      { outputTimeUs: 1_000_000, label: "1x | 00:01" },
      { outputTimeUs: 2_000_000, label: "1x | 00:02" },
      { outputTimeUs: 2_500_000, label: "2x | 00:02" },
      { outputTimeUs: 2_750_000, label: "2x | 00:03" },
      { outputTimeUs: 3_250_000, label: "2x | 00:04" },
      { outputTimeUs: 3_750_000, label: "2x | 00:05" },
    ]);
    expect(buildAnnotationCues([])).toEqual([]);
  });

  it("keeps cue construction bounded for multi-hour timelines", () => {
    const clips: Clip[] = [{
      id: "long",
      sourceStartUs: 0,
      sourceEndUs: 12 * 60 * 60 * 1_000_000 + 500_000,
      speed: 15,
    }];
    const cues = buildAnnotationCues(clips);
    expect(cues).toHaveLength(12 * 60 * 60 + 1);
    expect(cues.at(-1)).toEqual({ outputTimeUs: 2_880_000_000, label: "15x | 12:00:00" });
  });
});
