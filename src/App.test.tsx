import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { ExportProfileCatalog, ExportProgress, LoadedProject, MediaDescriptor, ProjectInfo } from "./domain/types";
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

const project: ProjectInfo = {
  name: "field-recording.videoedit",
  path: "/tmp/field-recording.videoedit",
};

const loadedProject: LoadedProject = {
  media: { ...media, mediaId: "project-media-1" },
  project,
  clips: [
    { id: "saved-first", sourceStartUs: 0, sourceEndUs: 4_000_000, speed: 1 },
    { id: "saved-last", sourceStartUs: 7_000_000, sourceEndUs: 12_000_000, speed: 1.25 },
  ],
  annotation: null,
};

const exportCatalog: ExportProfileCatalog = {
  profiles: [{
    id: "avfoundation.h264-mov",
    backendId: "avfoundation",
    label: "H.264 - QuickTime",
    extension: "mov",
    containerLabel: "QuickTime MOV",
    videoLabel: "H.264",
    audioLabel: "AAC",
    supportsPlaybackIntent: true,
    supportedCadences: ["preserve", "max-60"],
  }],
  recommendedSettings: { profileId: "avfoundation.h264-mov", cadence: "max-60" },
};

function mockClient(): MediaClient & { emitExport: (event: ExportProgress) => void } {
  let exportListener = (_event: ExportProgress) => undefined;
  return {
    openMedia: vi.fn().mockResolvedValue(media),
    openProject: vi.fn().mockResolvedValue(loadedProject),
    saveProject: vi.fn().mockResolvedValue(project),
    listAnnotationFonts: vi.fn().mockResolvedValue([
      { family: "Helvetica", supportsBold: true },
    ]),
    preparePreview: vi.fn().mockResolvedValue({ exportId: null, previewPath: "/tmp/proxy.mp4" }),
    listExportProfiles: vi.fn().mockResolvedValue(exportCatalog),
    chooseExportPath: vi.fn().mockResolvedValue("/tmp/field-recording-edited.mov"),
    startExport: vi.fn().mockResolvedValue({ exportId: "export-1" }),
    cancelExport: vi.fn().mockResolvedValue(undefined),
    notifyExportComplete: vi.fn().mockResolvedValue(undefined),
    onExportProgress: vi.fn(async (listener) => { exportListener = listener; return () => undefined; }),
    onPreviewProgress: vi.fn(async () => () => undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    previewUrl: (path) => path,
    emitExport: (event) => exportListener(event),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

afterEach(() => vi.restoreAllMocks());

describe("App", () => {
  it("controls timeline zoom independently and resets it for different media", async () => {
    const client = mockClient();
    const secondMedia = { ...media, mediaId: "media-2", name: "second-recording.mov" };
    vi.mocked(client.openMedia)
      .mockResolvedValueOnce(media)
      .mockResolvedValueOnce(secondMedia);
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    await screen.findByText("1920 x 1080 | Audio");

    const range = screen.getByRole("slider", { name: "Timeline zoom" });
    const zoomOut = screen.getByRole("button", { name: "Zoom timeline out" });
    const zoomIn = screen.getByRole("button", { name: "Zoom timeline in" });
    expect(range).toHaveValue("1");
    expect(screen.getByLabelText("Timeline zoom value")).toHaveTextContent("1x");
    expect(zoomOut).toBeDisabled();

    fireEvent.click(zoomIn);
    expect(range).toHaveValue("2");
    expect(screen.getByLabelText("Timeline zoom value")).toHaveTextContent("2x");
    expect(zoomOut).toBeEnabled();
    expect(screen.getByLabelText("Undo")).toBeDisabled();

    fireEvent.change(range, { target: { value: "128" } });
    expect(range).toHaveValue("128");
    expect(zoomIn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByText("second-recording.mov");
    await waitFor(() => expect(range).toHaveValue("1"));
    expect(screen.getByLabelText("Timeline zoom value")).toHaveTextContent("1x");
  });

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
    expect(input).toHaveAttribute("min", "1");
    expect(input).toHaveAttribute("max", "128");
    expect(screen.getByText("Audio is dropped above 8x.")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "128.01" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Enter a multiplier from 1 to 128 in increments of 0.01.")).toBeInTheDocument();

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

  it("saves a dirty edit and restores the saved project as a fresh equal-duration session", async () => {
    const client = mockClient();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 80, width: 800, height: 80, toJSON: () => ({}),
    });
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");

    fireEvent.pointerDown(screen.getByLabelText("Editor timeline").querySelector(".timeline-track")!, {
      clientX: 400,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));
    expect(screen.getByTitle("field-recording.mov *")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Save project"));
    await waitFor(() => expect(client.saveProject).toHaveBeenCalledTimes(1));
    expect(screen.getByTitle("field-recording.videoedit / field-recording.mov")).toBeInTheDocument();
    const submitted = vi.mocked(client.saveProject).mock.calls[0];
    expect(submitted[0]).toBe("media-1");
    expect(submitted[1]).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "4x" }));
    expect(screen.getByTitle("field-recording.videoedit * / field-recording.mov")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Undo"));
    expect(screen.getByTitle("field-recording.videoedit / field-recording.mov")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Redo"));
    expect(screen.getByTitle("field-recording.videoedit * / field-recording.mov")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Open project"));

    expect(await screen.findByLabelText("Clip 2, 1.25x")).toBeInTheDocument();
    expect(screen.getByTitle("field-recording.videoedit / field-recording.mov")).toBeInTheDocument();
    expect(screen.getByLabelText("Undo")).toBeDisabled();
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes and open another file?");
  });

  it("keeps edits made during an asynchronous save dirty and suppresses duplicate saves", async () => {
    const client = mockClient();
    const pending = deferred<ProjectInfo | null>();
    vi.mocked(client.saveProject).mockReturnValue(pending.promise);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 80, width: 800, height: 80, toJSON: () => ({}),
    });
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    fireEvent.pointerDown(screen.getByLabelText("Editor timeline").querySelector(".timeline-track")!, {
      clientX: 400,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));

    fireEvent.keyDown(window, { key: "s", metaKey: true });
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    await waitFor(() => expect(client.saveProject).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Save project")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Add annotation" }));
    await screen.findByRole("dialog", { name: "Add annotation" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    pending.resolve(project);

    await waitFor(() => expect(screen.getByLabelText("Save project")).toBeEnabled());
    expect(screen.getByTitle("field-recording.videoedit * / field-recording.mov")).toBeInTheDocument();
    expect(vi.mocked(client.saveProject).mock.calls[0][1][1].speed).toBe(1);
    expect(vi.mocked(client.saveProject).mock.calls[0][2]).toBeNull();
    expect(screen.getByRole("button", { name: "Edit annotation" })).toBeInTheDocument();
  });

  it("preserves the current editor when project loading fails", async () => {
    const client = mockClient();
    vi.mocked(client.openProject).mockRejectedValue({
      code: "source_changed",
      message: "the project source changed",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 80, width: 800, height: 80, toJSON: () => ({}),
    });
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    fireEvent.pointerDown(screen.getByLabelText("Editor timeline").querySelector(".timeline-track")!, {
      clientX: 400,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));

    fireEvent.click(screen.getByLabelText("Open project"));
    expect(await screen.findByRole("alertdialog", { name: "Project action failed" })).toBeInTheDocument();
    expect(screen.getByLabelText("Clip 2, 1x")).toBeInTheDocument();
    expect(screen.getByTitle("field-recording.mov *")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("loads and saves an intentionally empty project timeline", async () => {
    const client = mockClient();
    vi.mocked(client.openProject).mockResolvedValue({ ...loadedProject, clips: [] });
    render(<App client={client} />);
    fireEvent.click(screen.getByLabelText("Open project"));

    expect(await screen.findByText("No clips")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.getByTitle("field-recording.videoedit / field-recording.mov")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Save project"));
    await waitFor(() => expect(client.saveProject).toHaveBeenCalledWith("project-media-1", [], null));
  });

  it("adds, saves, undoes, redoes, and exports an annotation", async () => {
    const client = mockClient();
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");

    fireEvent.click(screen.getByRole("button", { name: "Add annotation" }));
    await screen.findByRole("dialog", { name: "Add annotation" });
    await waitFor(() => expect(client.listAnnotationFonts).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByRole("spinbutton", { name: "Font size" }), {
      target: { value: "48" },
    });
    fireEvent.change(screen.getByLabelText("Color"), { target: { value: "#00FF00" } });
    fireEvent.click(screen.getByRole("button", { name: "Top left" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Edge margin" }), {
      target: { value: "16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    const expectedAnnotation = {
      fontFamily: "Helvetica",
      fontSizePx: 48,
      color: "#00ff00",
      bold: true,
      position: "top-left",
      marginPx: 16,
    };
    expect(await screen.findByRole("button", { name: "Edit annotation" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTitle("field-recording.mov *")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Save project"));
    await waitFor(() => expect(client.saveProject).toHaveBeenCalledWith(
      "media-1",
      [expect.objectContaining({ id: expect.any(String), speed: 1 })],
      expectedAnnotation,
    ));
    fireEvent.click(screen.getByLabelText("Undo"));
    expect(screen.getByRole("button", { name: "Add annotation" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByLabelText("Redo"));
    expect(screen.getByRole("button", { name: "Edit annotation" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export..." }));
    await waitFor(() => expect(client.startExport).toHaveBeenCalledWith(
      "media-1",
      [expect.objectContaining({ speed: 1 })],
      expectedAnnotation,
      "/tmp/field-recording-edited.mov",
      { profileId: "avfoundation.h264-mov", cadence: "max-60" },
    ));
  });

  it("starts export and presents successful completion", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const client = mockClient();
    render(<App client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open video" }));
    await screen.findByText("field-recording.mov");
    await screen.findByText("1920 x 1080 | Audio");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("dialog");
    fireEvent.click(await screen.findByRole("button", { name: "Export..." }));
    await waitFor(() => expect(client.startExport).toHaveBeenCalled());
    expect(screen.getByLabelText("Export progress")).toHaveAttribute("value", "0");
    expect(screen.getByText("Estimating time remaining...")).toBeInTheDocument();
    act(() => client.emitExport({ exportId: "export-1", progress: 0.1, status: "exporting" }));
    now = 2_000;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.3, status: "exporting" }));
    expect(screen.getByLabelText("Export progress")).toHaveAttribute("value", "0.3");
    expect(screen.getByText("About 10 seconds remaining")).toBeInTheDocument();
    act(() => client.emitExport({ exportId: "export-1", progress: 1, status: "exporting" }));
    expect(screen.getByText("Finishing export...")).toBeInTheDocument();
    act(() => client.emitExport({ exportId: "export-1", progress: 1, status: "completed", destination: "/tmp/output.mp4" }));
    expect(await screen.findByText("Export complete")).toBeInTheDocument();
    expect(screen.queryByText(/remaining|Finishing export/)).not.toBeInTheDocument();
    expect(client.notifyExportComplete).toHaveBeenCalledWith("/tmp/output.mp4");
    fireEvent.click(screen.getByRole("button", { name: /Reveal in Finder/ }));
    expect(client.reveal).toHaveBeenCalledWith("/tmp/output.mp4");
  });
});
