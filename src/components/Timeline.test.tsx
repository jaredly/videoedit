import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditState } from "../domain/types";
import { Timeline } from "./Timeline";

function timelineState(durationsUs: number[]): EditState {
  let sourceStartUs = 0;
  const clips = durationsUs.map((durationUs, index) => {
    const clip = {
      id: `clip-${index}`,
      sourceStartUs,
      sourceEndUs: sourceStartUs + durationUs,
      speed: 1,
    };
    sourceStartUs += durationUs;
    return clip;
  });
  return {
    sourceDurationUs: sourceStartUs,
    clips,
    annotation: null,
    selectedClipId: clips[0]?.id ?? null,
  };
}

function mockTimelineSize(initialWidth: number) {
  let width = initialWidth;
  let resize: (() => void) | null = null;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientLeft", "get").mockReturnValue(1);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
    x: 10,
    y: 0,
    left: 10,
    top: 0,
    right: 12 + width,
    bottom: 80,
    width: width + 2,
    height: 80,
    toJSON: () => ({}),
  }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resize = () => callback([], {} as ResizeObserver);
    }

    observe() {}
    unobserve() {}
    disconnect() {}
  });
  return {
    resizeTo(nextWidth: number) {
      width = nextWidth;
      if (!resize) throw new Error("timeline resize observer was not installed");
      resize();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Timeline", () => {
  it("renders and scrubs a short clip with the same minimum-width layout", () => {
    mockTimelineSize(200);
    const onSeek = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <Timeline
        state={timelineState([100_000, 9_900_000])}
        playheadUs={100_000}
        zoom={1}
        onSeek={onSeek}
        onSelect={onSelect}
        onEdit={vi.fn()}
      />,
    );

    const track = container.querySelector<HTMLElement>(".timeline-track")!;
    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("16px");
    expect(screen.getByLabelText("Clip 2, 1x").style.width).toBe("184px");
    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("16px");

    fireEvent.pointerDown(track, { button: 0, clientX: 19, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(50_000);
    expect(onSelect).toHaveBeenLastCalledWith("clip-0");

    fireEvent.pointerMove(track, { clientX: 27, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(100_000);
    expect(onSelect).toHaveBeenLastCalledWith("clip-1");
    fireEvent.pointerUp(track, { pointerId: 1 });
  });

  it("recalculates segment and playhead geometry after resize", () => {
    const size = mockTimelineSize(200);
    const { container } = render(
      <Timeline
        state={timelineState([100_000, 9_900_000])}
        playheadUs={5_050_000}
        zoom={1}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("108px");
    act(() => size.resizeTo(300));
    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("16px");
    expect(screen.getByLabelText("Clip 2, 1x").style.width).toBe("284px");
    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("158px");
  });

  it("includes horizontal scroll in overflow scrubbing and reveals the playhead", async () => {
    mockTimelineSize(40);
    const onSeek = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <Timeline
        state={timelineState([1_000, 1_000, 8_000])}
        playheadUs={10_000}
        zoom={1}
        onSeek={onSeek}
        onSelect={onSelect}
        onEdit={vi.fn()}
      />,
    );

    const track = container.querySelector<HTMLElement>(".timeline-track")!;
    expect(container.querySelector<HTMLElement>(".timeline-content")!.style.width).toBe("48px");
    await waitFor(() => expect(track.scrollLeft).toBe(8));
    expect(container.querySelector<HTMLElement>(".timeline-ruler")!.scrollLeft).toBe(8);

    fireEvent.pointerDown(track, { button: 0, clientX: 19, pointerId: 2 });
    expect(onSeek).toHaveBeenLastCalledWith(1_000);
    expect(onSelect).toHaveBeenLastCalledWith("clip-1");
  });

  it("keeps minimum-width geometry fixed while preserving a visible playhead offset", () => {
    mockTimelineSize(200);
    const state = timelineState([100_000, 9_900_000]);
    const { container, rerender } = render(
      <Timeline
        state={state}
        playheadUs={100_000}
        zoom={1}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    const track = container.querySelector<HTMLElement>(".timeline-track")!;

    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("16px");
    rerender(
      <Timeline
        state={state}
        playheadUs={100_000}
        zoom={2}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("16px");
    expect(screen.getByLabelText("Clip 2, 1x").style.width).toBe("384px");
    expect(container.querySelector<HTMLElement>(".timeline-content")!.style.width).toBe("400px");
    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("16px");
    expect(track.scrollLeft).toBe(0);
    expect(container.querySelector<HTMLElement>(".timeline-ruler")!.scrollLeft).toBe(0);
  });

  it("preserves a visible playhead offset when a clip becomes naturally sized", () => {
    mockTimelineSize(200);
    const state = timelineState([300_000, 9_700_000]);
    const { container, rerender } = render(
      <Timeline
        state={state}
        playheadUs={300_000}
        zoom={1}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    const track = container.querySelector<HTMLElement>(".timeline-track")!;

    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("16px");
    rerender(
      <Timeline
        state={state}
        playheadUs={300_000}
        zoom={4}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("24px");
    expect(screen.getByLabelText("Clip 2, 1x").style.width).toBe("776px");
    expect(container.querySelector<HTMLElement>(".timeline-content")!.style.width).toBe("800px");
    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("24px");
    expect(track.scrollLeft).toBe(8);
    expect(container.querySelector<HTMLElement>(".timeline-ruler")!.scrollLeft).toBe(8);
  });

  it("preserves the viewport-center time when the playhead is offscreen", () => {
    mockTimelineSize(200);
    const state = timelineState([10_000_000]);
    const { container, rerender } = render(
      <Timeline
        state={state}
        playheadUs={0}
        zoom={2}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    const track = container.querySelector<HTMLElement>(".timeline-track")!;
    track.scrollLeft = 100;
    fireEvent.scroll(track);

    rerender(
      <Timeline
        state={state}
        playheadUs={0}
        zoom={3}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(track.scrollLeft).toBe(200);
    expect(container.querySelector<HTMLElement>(".timeline-ruler")!.scrollLeft).toBe(200);
  });

  it("uses the stored scroll position while zooming out", () => {
    mockTimelineSize(200);
    const state = timelineState([10_000_000]);
    const { container, rerender } = render(
      <Timeline
        state={state}
        playheadUs={5_000_000}
        zoom={3}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    const track = container.querySelector<HTMLElement>(".timeline-track")!;
    track.scrollLeft = 200;
    fireEvent.scroll(track);

    // Browsers may clamp the DOM value as soon as the content becomes smaller.
    track.scrollLeft = 0;
    rerender(
      <Timeline
        state={state}
        playheadUs={5_000_000}
        zoom={2}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(track.scrollLeft).toBe(100);
    expect(container.querySelector<HTMLElement>(".timeline-ruler")!.scrollLeft).toBe(100);
  });

  it("renders high-zoom ticks at the same piecewise boundary as the playhead", () => {
    mockTimelineSize(600);
    const { container } = render(
      <Timeline
        state={timelineState([100_000, 9_900_000])}
        playheadUs={100_000}
        zoom={32}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Clip 1, 1x").style.width).toBe("192px");
    expect(container.querySelector<HTMLElement>(".playhead")!.style.left).toBe("192px");
    expect(container.querySelector<HTMLElement>("[data-time-us='100000']")!.style.left).toBe("192px");
    expect(container.querySelector<HTMLElement>(".timeline-ruler-content")!.style.width).toBe("19200px");
  });

  it("uses a resize listener when ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(
      <Timeline
        state={timelineState([1_000_000])}
        playheadUs={0}
        zoom={1}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(add).toHaveBeenCalledWith("resize", expect.any(Function));
    unmount();
    expect(remove).toHaveBeenCalledWith("resize", expect.any(Function));
  });
});
