import { describe, expect, it } from "vitest";
import { containedPreviewSize } from "./VideoPreview";

describe("containedPreviewSize", () => {
  it("centers sizing on the limiting dimension without changing aspect ratio", () => {
    expect(containedPreviewSize(860, 316, 320, 180)).toEqual({ width: 562, height: 316 });
    expect(containedPreviewSize(300, 500, 320, 180)).toEqual({ width: 300, height: 169 });
  });

  it("rejects invalid dimensions", () => {
    expect(containedPreviewSize(0, 316, 320, 180)).toBeNull();
    expect(containedPreviewSize(860, 316, Number.NaN, 180)).toBeNull();
  });
});
