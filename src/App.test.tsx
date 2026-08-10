import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import type { ExportProgress, MediaDescriptor } from "./domain/types";
import type { MediaClient } from "./media/client";

const media: MediaDescriptor = {
  mediaId: "media-1",
  name: "field-recording.mov",
  previewPath: "/tmp/field-recording.mov",
  durationUs: 12_000_000,
  width: 1920,
  height: 1080,
  hasAudio: true,
};

function mockClient(): MediaClient & { emitExport: (event: ExportProgress) => void } {
  let exportListener = (_event: ExportProgress) => undefined;
  return {
    openMedia: vi.fn().mockResolvedValue(media),
    preparePreview: vi.fn().mockResolvedValue({ exportId: null, previewPath: "/tmp/proxy.mp4" }),
    chooseExportPath: vi.fn().mockResolvedValue("/tmp/field-recording-edited.mp4"),
    startExport: vi.fn().mockResolvedValue({ exportId: "export-1" }),
    cancelExport: vi.fn().mockResolvedValue(undefined),
    onExportProgress: vi.fn(async (listener) => { exportListener = listener; return () => undefined; }),
    onPreviewProgress: vi.fn(async () => () => undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    previewUrl: (path) => path,
    emitExport: (event) => exportListener(event),
  };
}

describe("App", () => {
  it("opens media and performs split, speed, delete, undo, and redo", async () => {
    const client = mockClient();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 80, width: 800, height: 80, toJSON: () => ({}),
    });
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    expect(await screen.findByText("1920 x 1080 | Audio")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByLabelText("Editor timeline").querySelector(".timeline-track")!, { clientX: 400, pointerId: 1 });
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));
    expect(screen.getByLabelText("Clip 2, 1x")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "4x" }));
    expect(screen.getByLabelText("Clip 2, 4x")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    expect(screen.queryByLabelText("Clip 2, 4x")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Undo"));
    expect(screen.getByLabelText("Clip 2, 4x")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Redo"));
    expect(screen.queryByLabelText("Clip 2, 4x")).not.toBeInTheDocument();
  });

  it("edits the exact right-clicked clip with a validated custom speed", async () => {
    const client = mockClient();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 80, width: 800, height: 80, toJSON: () => ({}),
    });
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    await screen.findByText("1920 x 1080 | Audio");

    const timeline = screen.getByLabelText("Editor timeline");
    fireEvent.pointerDown(timeline.querySelector(".timeline-track")!, { button: 0, clientX: 400, pointerId: 1 });
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));
    fireEvent.click(screen.getByLabelText("Clip 1, 1x"));

    const rightClip = screen.getByLabelText("Clip 2, 1x");
    const playhead = timeline.querySelector<HTMLElement>(".playhead")!;
    const playheadPosition = playhead.style.left;
    fireEvent.pointerDown(rightClip, { button: 2, clientX: 760, pointerId: 2 });
    expect(playhead.style.left).toBe(playheadPosition);
    expect(fireEvent.contextMenu(rightClip)).toBe(false);

    expect(rightClip).toHaveClass("selected");
    expect(screen.getByRole("dialog", { name: "Clip speed" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(screen.getByLabelText("Clip 2, 1x")).toBeInTheDocument();
    const input = screen.getByRole("spinbutton", { name: "Speed multiplier" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue(1);

    fireEvent.change(input, { target: { value: "1.234" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Enter a multiplier from 1 to 15 in increments of 0.01.")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "1.25" } });
    fireEvent.submit(input.closest("form")!);
    const editedClip = await screen.findByLabelText("Clip 2, 1.25x");
    expect(screen.queryByRole("dialog", { name: "Clip speed" })).not.toBeInTheDocument();
    await waitFor(() => expect(editedClip).toHaveFocus());

    fireEvent.click(screen.getByLabelText("Undo"));
    expect(screen.getByLabelText("Clip 2, 1x")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Redo"));
    expect(screen.getByLabelText("Clip 2, 1.25x")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    const twoSpeedClip = screen.getByLabelText("Clip 2, 2x");
    fireEvent.contextMenu(twoSpeedClip);
    fireEvent.submit(screen.getByRole("spinbutton", { name: "Speed multiplier" }).closest("form")!);
    fireEvent.click(screen.getByLabelText("Undo"));
    expect(screen.getByLabelText("Clip 2, 1.25x")).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByLabelText("Clip 2, 1.25x"));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Speed multiplier" }), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Clip 2, 1.25x")).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByLabelText("Clip 2, 1.25x"));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Speed multiplier" }), { target: { value: "1.5" } });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Clip speed" }), { key: "Escape" });
    expect(screen.getByLabelText("Clip 2, 1.25x")).toBeInTheDocument();
  });

  it("starts export and presents successful completion", async () => {
    const client = mockClient();
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    await screen.findByText("1920 x 1080 | Audio");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(client.startExport).toHaveBeenCalled());
    client.emitExport({ exportId: "export-1", progress: 1, status: "completed", destination: "/tmp/output.mp4" });
    expect(await screen.findByText("Export complete")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reveal in Finder/ }));
    expect(client.reveal).toHaveBeenCalledWith("/tmp/output.mp4");
  });
});
