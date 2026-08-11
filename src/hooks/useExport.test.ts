import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnnotationFontOption, ExportProgress, MediaDescriptor } from "../domain/types";
import type { MediaClient } from "../media/client";
import { useExport } from "./useExport";

type MockMediaClient = MediaClient & {
  emitExport: (event: ExportProgress) => void;
};

const clip = { id: "clip-1", sourceStartUs: 0, sourceEndUs: 10_000_000, speed: 1 };

function mockClient(): MockMediaClient {
  let listener = (_event: ExportProgress) => undefined;
  return {
    notifyExportComplete: vi.fn().mockResolvedValue(undefined),
    openMedia: vi.fn().mockResolvedValue(null as MediaDescriptor | null),
    openProject: vi.fn().mockResolvedValue(null),
    saveProject: vi.fn().mockResolvedValue(null),
    listAnnotationFonts: vi.fn().mockResolvedValue([] as AnnotationFontOption[]),
    preparePreview: vi.fn().mockResolvedValue({ exportId: null, previewPath: null }),
    chooseExportPath: vi.fn().mockResolvedValue("/tmp/output.mp4"),
    startExport: vi.fn().mockResolvedValue({ exportId: "export-1" }),
    cancelExport: vi.fn().mockResolvedValue(undefined),
    onExportProgress: vi.fn(async (nextListener) => {
      listener = nextListener;
      return () => undefined;
    }),
    onPreviewProgress: vi.fn(async () => () => undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    previewUrl: (path) => path,
    emitExport: (event) => listener(event),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("useExport", () => {
  it("warms up a matching estimate and handles finishing and completion", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const client = mockClient();
    const { result } = renderHook(() => useExport(client));
    await waitFor(() => expect(client.onExportProgress).toHaveBeenCalledOnce());

    await act(async () => { await result.current.start("media-1", [clip], null); });
    expect(result.current).toMatchObject({
      status: "exporting",
      progress: 0,
      timeRemaining: "Estimating time remaining...",
    });

    act(() => client.emitExport({ exportId: "export-1", progress: 0.1, status: "exporting" }));
    now = 1_999;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.2, status: "exporting" }));
    expect(result.current.progress).toBe(0.2);
    expect(result.current.timeRemaining).toBe("Estimating time remaining...");

    now = 2_000;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.3, status: "exporting" }));
    expect(result.current.progress).toBe(0.3);
    expect(result.current.timeRemaining).toBe("About 10 seconds remaining");

    act(() => client.emitExport({ exportId: "another-export", progress: 0.9, status: "exporting" }));
    expect(result.current.progress).toBe(0.3);
    expect(result.current.timeRemaining).toBe("About 10 seconds remaining");

    act(() => client.emitExport({ exportId: "export-1", progress: 1, status: "exporting" }));
    expect(result.current.timeRemaining).toBe("Finishing export...");

    act(() => client.emitExport({
      exportId: "export-1",
      progress: 1,
      status: "completed",
      destination: "/tmp/output.mp4",
    }));
    expect(result.current).toMatchObject({
      status: "completed",
      progress: 1,
      timeRemaining: "Estimating time remaining...",
      destination: "/tmp/output.mp4",
    });
  });

  it("resets estimate history and identity for a second export", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const client = mockClient();
    vi.mocked(client.startExport)
      .mockResolvedValueOnce({ exportId: "export-1" })
      .mockResolvedValueOnce({ exportId: "export-2" });
    const { result } = renderHook(() => useExport(client));
    await waitFor(() => expect(client.onExportProgress).toHaveBeenCalledOnce());

    await act(async () => { await result.current.start("media-1", [clip], null); });
    act(() => client.emitExport({ exportId: "export-1", progress: 0.1, status: "exporting" }));
    now = 2_000;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.3, status: "exporting" }));
    expect(result.current.timeRemaining).toBe("About 10 seconds remaining");
    act(() => client.emitExport({ exportId: "export-1", progress: 1, status: "completed" }));
    act(() => result.current.dismiss());

    now = 10_000;
    await act(async () => { await result.current.start("media-1", [clip], null); });
    expect(result.current).toMatchObject({
      status: "exporting",
      progress: 0,
      timeRemaining: "Estimating time remaining...",
    });
    act(() => client.emitExport({ exportId: "export-1", progress: 0.9, status: "exporting" }));
    expect(result.current.progress).toBe(0);
    act(() => client.emitExport({ exportId: "export-2", progress: 0.2, status: "exporting" }));
    expect(result.current.progress).toBe(0.2);
    expect(result.current.timeRemaining).toBe("Estimating time remaining...");
  });

  it("keeps cancellation of the path idle and clears a start failure", async () => {
    const client = mockClient();
    vi.mocked(client.chooseExportPath).mockResolvedValueOnce(null);
    const { result } = renderHook(() => useExport(client));
    await waitFor(() => expect(client.onExportProgress).toHaveBeenCalledOnce());

    await act(async () => { await result.current.start("media-1", [clip], null); });
    expect(result.current.status).toBe("idle");
    expect(client.startExport).not.toHaveBeenCalled();

    vi.mocked(client.chooseExportPath).mockResolvedValueOnce("/tmp/output.mp4");
    vi.mocked(client.startExport).mockRejectedValueOnce(new Error("could not start"));
    await act(async () => { await result.current.start("media-1", [clip], null); });
    expect(result.current).toMatchObject({
      status: "failed",
      progress: 0,
      timeRemaining: "Estimating time remaining...",
      error: "could not start",
    });
  });

  it.each([
    { status: "cancelled" as const, error: undefined },
    { status: "failed" as const, error: "encoding failed" },
  ])("clears an estimate after a $status terminal event", async ({ status, error }) => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const client = mockClient();
    const { result } = renderHook(() => useExport(client));
    await waitFor(() => expect(client.onExportProgress).toHaveBeenCalledOnce());
    await act(async () => { await result.current.start("media-1", [clip], null); });
    act(() => client.emitExport({ exportId: "export-1", progress: 0.1, status: "exporting" }));
    now = 2_000;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.3, status: "exporting" }));
    expect(result.current.timeRemaining).toBe("About 10 seconds remaining");

    if (status === "cancelled") {
      await act(async () => { await result.current.cancel(); });
      expect(client.cancelExport).toHaveBeenCalledWith("export-1");
    }
    act(() => client.emitExport({ exportId: "export-1", progress: 0, status, error }));
    expect(result.current).toMatchObject({
      status,
      progress: 0.3,
      timeRemaining: "Estimating time remaining...",
      error: error ?? null,
    });
  });

  it("disposes its export listener on unmount", async () => {
    const client = mockClient();
    const dispose = vi.fn();
    vi.mocked(client.onExportProgress).mockResolvedValueOnce(dispose);
    const { unmount } = renderHook(() => useExport(client));
    await waitFor(() => expect(client.onExportProgress).toHaveBeenCalledOnce());

    unmount();

    expect(dispose).toHaveBeenCalledOnce();
  });
});
