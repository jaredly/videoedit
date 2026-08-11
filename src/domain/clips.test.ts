import { describe, expect, it } from "vitest";
import {
  MIN_CLIP_DURATION_US,
  createInitialState,
  createRestoredState,
  deleteSelectedClip,
  hasEdits,
  persistentEditSnapshot,
  setAnnotation,
  setClipSpeed,
  setSelectedClipSpeed,
  splitClip,
  validateEditState,
} from "./clips";
import { outputDurationUs, outputToSource, sourceToOutput } from "./time";

describe("clip edits", () => {
  it("splits strictly inside the selected range and selects the right clip", () => {
    const initial = createInitialState(10_000_000, () => "whole");
    const next = splitClip(initial, 4_000_000, () => "right");
    expect(next.clips).toEqual([
      { id: "whole", sourceStartUs: 0, sourceEndUs: 4_000_000, speed: 1 },
      { id: "right", sourceStartUs: 4_000_000, sourceEndUs: 10_000_000, speed: 1 },
    ]);
    expect(next.selectedClipId).toBe("right");
    expect(validateEditState(next)).toEqual([]);
  });

  it("rejects boundary splits and repairs selection after deletion", () => {
    const initial = createInitialState(1_000_000, () => "whole");
    expect(splitClip(initial, MIN_CLIP_DURATION_US - 1)).toBe(initial);
    const split = splitClip(initial, 500_000, () => "right");
    const deleted = deleteSelectedClip(split);
    expect(deleted.clips.map((clip) => clip.id)).toEqual(["whole"]);
    expect(deleted.selectedClipId).toBe("whole");
  });

  it("supports an intentionally empty timeline", () => {
    const initial = createInitialState(1_000_000, () => "whole");
    const deleted = deleteSelectedClip(initial);
    expect(deleted.clips).toEqual([]);
    expect(deleted.selectedClipId).toBeNull();
    expect(validateEditState(deleted)).toEqual([]);
  });

  it("restores project clips with deterministic selection and persistent snapshots", () => {
    const clips = [
      { id: "first", sourceStartUs: 0, sourceEndUs: 400_000, speed: 1.25 },
      { id: "last", sourceStartUs: 600_000, sourceEndUs: 1_000_000, speed: 4 },
    ];
    const restored = createRestoredState(1_000_000, clips);
    expect(restored).toEqual({
      sourceDurationUs: 1_000_000,
      clips,
      annotation: null,
      selectedClipId: "first",
    });
    expect(restored.clips).not.toBe(clips);
    expect(persistentEditSnapshot(restored.clips, restored.annotation))
      .toBe(persistentEditSnapshot(clips, null));
    expect(persistentEditSnapshot({ ...restored, selectedClipId: "last" }.clips, restored.annotation))
      .toBe(persistentEditSnapshot(restored.clips, restored.annotation));

    expect(createRestoredState(1_000_000, [])).toEqual({
      sourceDurationUs: 1_000_000,
      clips: [],
      annotation: null,
      selectedClipId: null,
    });
    expect(() => createRestoredState(1_000_000, [
      { id: "bad", sourceStartUs: 0, sourceEndUs: 20_000, speed: 1.234 },
    ])).toThrow("project edit state is invalid");
  });

  it("applies custom rates to an explicit clip and reports edits", () => {
    const initial = createInitialState(8_000_000, () => "whole");
    const spedUp = setClipSpeed(initial, "whole", 1.25);
    expect(spedUp.clips[0].speed).toBe(1.25);
    expect(outputDurationUs(spedUp.clips)).toBe(6_400_000);
    expect(hasEdits(initial)).toBe(false);
    expect(hasEdits(spedUp)).toBe(true);
    expect(setClipSpeed(initial, "missing", 2)).toBe(initial);
    expect(setClipSpeed(initial, "whole", 1.234)).toBe(initial);
    expect(setSelectedClipSpeed(initial, 1)).toBe(initial);
  });

  it("adds, replaces, removes, and snapshots annotation settings", () => {
    const initial = createInitialState(8_000_000, () => "whole");
    const annotation = {
      fontFamily: "Helvetica",
      fontSizePx: 48,
      color: "#ffffff",
      bold: true,
      position: "bottom-right" as const,
      marginPx: 128,
    };
    const annotated = setAnnotation(initial, annotation);
    expect(annotated.annotation).toEqual(annotation);
    expect(annotated.annotation).not.toBe(annotation);
    expect(hasEdits(annotated)).toBe(true);
    expect(setAnnotation(annotated, { ...annotation })).toBe(annotated);
    expect(persistentEditSnapshot(initial.clips, initial.annotation))
      .not.toBe(persistentEditSnapshot(annotated.clips, annotated.annotation));
    expect(setAnnotation(annotated, null).annotation).toBeNull();
  });

  it("rejects malformed ranges, ordering, speed, selection, and IDs", () => {
    const errors = validateEditState({
      sourceDurationUs: 1_000_000,
      annotation: null,
      selectedClipId: "missing",
      clips: [
        { id: "same", sourceStartUs: 500_000, sourceEndUs: 900_000, speed: 1 },
        { id: "same", sourceStartUs: 400_000, sourceEndUs: 1_100_000, speed: 1.234 },
      ],
    });
    expect(errors.length).toBeGreaterThanOrEqual(5);
  });
});

describe("time mapping", () => {
  const clips = [
    { id: "a", sourceStartUs: 0, sourceEndUs: 2_000_000, speed: 1 as const },
    { id: "b", sourceStartUs: 4_000_000, sourceEndUs: 8_000_000, speed: 2 as const },
    { id: "c", sourceStartUs: 9_000_000, sourceEndUs: 13_000_000, speed: 4 as const },
  ];

  it("calculates duration across kept ranges and rates", () => {
    expect(outputDurationUs(clips)).toBe(5_000_000);
  });

  it("maps exact output boundaries to the following clip", () => {
    expect(outputToSource(clips, 2_000_000)?.clip.id).toBe("b");
    expect(outputToSource(clips, 2_000_000)?.sourceTimeUs).toBe(4_000_000);
    expect(outputToSource(clips, 2_000_000)?.retainedTimeUs).toBe(2_000_000);
    expect(outputToSource(clips, 5_000_000)?.sourceTimeUs).toBe(13_000_000);
    expect(outputToSource(clips, 5_000_000)?.retainedTimeUs).toBe(10_000_000);
  });

  it("round-trips retained source times", () => {
    for (const sourceTimeUs of [0, 1_000_000, 4_000_000, 6_000_000, 9_000_000, 11_000_000]) {
      const output = sourceToOutput(clips, sourceTimeUs);
      expect(output).not.toBeNull();
      expect(outputToSource(clips, output!.outputTimeUs)?.sourceTimeUs).toBe(sourceTimeUs);
    }
    expect(sourceToOutput(clips, 3_000_000)).toBeNull();
  });

  it("rounds fractional mappings to integer microseconds at clip boundaries", () => {
    const fractional = [
      { id: "a", sourceStartUs: 0, sourceEndUs: 1_000_001, speed: 1.5 },
      { id: "b", sourceStartUs: 2_000_000, sourceEndUs: 2_500_000, speed: 1.25 },
    ];
    expect(outputDurationUs(fractional)).toBe(1_066_667);
    expect(outputToSource(fractional, 1)?.sourceTimeUs).toBe(2);
    expect(Number.isSafeInteger(outputToSource(fractional, 1)?.sourceTimeUs)).toBe(true);
    expect(outputToSource(fractional, 666_667)?.clip.id).toBe("b");
    expect(outputToSource(fractional, 666_667)?.sourceTimeUs).toBe(2_000_000);

    const mapped = sourceToOutput(fractional, 1);
    expect(mapped).not.toBeNull();
    expect(Math.abs(outputToSource(fractional, mapped!.outputTimeUs)!.sourceTimeUs - 1)).toBeLessThanOrEqual(1);
  });
});
