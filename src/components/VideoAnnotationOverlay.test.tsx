import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { VideoAnnotationOverlay } from "./VideoAnnotationOverlay";

describe("VideoAnnotationOverlay", () => {
  it("scales source-pixel typography and margins inside the contained video", () => {
    const { container } = render(
      <VideoAnnotationOverlay
        settings={{
          fontFamily: "Helvetica",
          fontSizePx: 48,
          color: "#7fd1b9",
          bold: true,
          position: "bottom-right",
          marginPx: 30,
        }}
        label="1.25x | 1:00:00"
        mediaWidth={1920}
        videoSize={{ width: 640, height: 360 }}
      />,
    );
    const overlay = container.querySelector<HTMLElement>(".video-annotation-overlay")!;
    expect(overlay).toHaveStyle({
      width: "640px",
      height: "360px",
      alignItems: "end",
      justifyItems: "end",
      paddingRight: "10px",
      paddingBottom: "10px",
    });
    expect(screen.getByText("1.25x | 1:00:00")).toHaveStyle({
      color: "rgb(127, 209, 185)",
      fontFamily: "Helvetica",
      fontSize: "16px",
      fontWeight: "700",
      textAlign: "right",
    });
    expect(overlay).toHaveAttribute("aria-hidden", "true");
  });

  it("ignores edge margin for centered portrait placement", () => {
    const { container } = render(
      <VideoAnnotationOverlay
        settings={{
          fontFamily: "Monaco",
          fontSizePx: 24,
          color: "#ffffff",
          bold: false,
          position: "center",
          marginPx: 80,
        }}
        label="1x | 00:00"
        mediaWidth={180}
        videoSize={{ width: 180, height: 320 }}
      />,
    );
    expect(container.querySelector(".video-annotation-overlay")).toHaveStyle({
      alignItems: "center",
      justifyItems: "center",
      padding: "0px",
    });
  });
});
