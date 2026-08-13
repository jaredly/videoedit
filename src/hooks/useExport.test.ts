import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnnotationFontOption, ExportProfileCatalog, ExportProgress, MediaDescriptor } from "../domain/types";
import type { MediaClient } from "../media/client";
import { useExport } from "./useExport";

type MockMediaClient = MediaClient & { emitExport: (event: ExportProgress) => void };
const clip = { id: "clip-1", sourceStartUs: 0, sourceEndUs: 10_000_000, speed: 1 };
const catalog: ExportProfileCatalog = {
  profiles: [
    { id: "avfoundation.h264-mov", backendId: "avfoundation", label: "H.264 - QuickTime", extension: "mov", containerLabel: "QuickTime MOV", videoLabel: "H.264", audioLabel: "AAC", supportsPlaybackIntent: true, supportedCadences: ["preserve", "max-60"] },
    { id: "avfoundation.hevc-mp4", backendId: "avfoundation", label: "HEVC - MP4", extension: "mp4", containerLabel: "MP4", videoLabel: "HEVC", audioLabel: "AAC", supportsPlaybackIntent: false, supportedCadences: ["preserve", "max-60"] },
  ],
  recommendedSettings: { profileId: "avfoundation.h264-mov", cadence: "max-60" },
};

function mockClient(): MockMediaClient {
  let listener = (_event: ExportProgress) => undefined;
  return {
    notifyExportComplete: vi.fn().mockResolvedValue(undefined),
    openMedia: vi.fn().mockResolvedValue(null as MediaDescriptor | null),
    openProject: vi.fn().mockResolvedValue(null),
    saveProject: vi.fn().mockResolvedValue(null),
    listAnnotationFonts: vi.fn().mockResolvedValue([] as AnnotationFontOption[]),
    preparePreview: vi.fn().mockResolvedValue({ exportId: null, previewPath: null }),
    listExportProfiles: vi.fn().mockResolvedValue(catalog),
    chooseExportPath: vi.fn().mockResolvedValue("/tmp/output.mov"),
    startExport: vi.fn().mockResolvedValue({ exportId: "export-1" }),
    cancelExport: vi.fn().mockResolvedValue(undefined),
    onExportProgress: vi.fn(async (next) => { listener = next; return () => undefined; }),
    onPreviewProgress: vi.fn(async () => () => undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    previewUrl: (path) => path,
    emitExport: (event) => listener(event),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("useExport", () => {
  it("loads the recommendation before choosing a destination and submits a stable snapshot", async () => {
    const client = mockClient();
    const clips = [{ ...clip }];
    const { result } = renderHook(() => useExport(client));
    await act(async () => { result.current.open("media-1", clips, null); });
    await waitFor(() => expect(result.current.phase).toBe("configure"));
    expect(result.current.settings).toEqual(catalog.recommendedSettings);
    expect(client.chooseExportPath).not.toHaveBeenCalled();

    clips[0].speed = 4;
    await act(async () => { await result.current.submit(); });
    expect(client.chooseExportPath).toHaveBeenCalledWith("media-1", catalog.recommendedSettings);
    expect(client.startExport).toHaveBeenCalledWith(
      "media-1", [{ ...clip, speed: 1 }], null, "/tmp/output.mov", catalog.recommendedSettings,
    );
    expect(result.current.phase).toBe("exporting");
  });

  it("returns to configuration after save cancellation and retains choices for another export", async () => {
    const client = mockClient();
    vi.mocked(client.chooseExportPath).mockResolvedValueOnce(null).mockResolvedValueOnce("/tmp/output.mp4");
    const { result } = renderHook(() => useExport(client));
    act(() => result.current.open("media-1", [clip], null));
    await waitFor(() => expect(result.current.phase).toBe("configure"));
    act(() => { result.current.selectProfile("avfoundation.hevc-mp4"); result.current.selectCadence("preserve"); });
    await act(async () => { await result.current.submit(); });
    expect(result.current.phase).toBe("configure");
    await act(async () => { await result.current.submit(); });
    act(() => client.emitExport({ exportId: "export-1", progress: 1, status: "completed", destination: "/tmp/output.mp4" }));
    expect(result.current.phase).toBe("completed");
    act(() => result.current.exportAnother());
    expect(result.current).toMatchObject({ phase: "configure", settings: { profileId: "avfoundation.hevc-mp4", cadence: "preserve" } });
  });

  it("filters stale events and computes progress estimates", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const client = mockClient();
    const { result } = renderHook(() => useExport(client));
    act(() => result.current.open("media-1", [clip], null));
    await waitFor(() => expect(result.current.phase).toBe("configure"));
    await act(async () => { await result.current.submit(); });
    act(() => client.emitExport({ exportId: "stale", progress: 0.9, status: "exporting" }));
    expect(result.current.progress).toBe(0);
    act(() => client.emitExport({ exportId: "export-1", progress: 0.1, status: "exporting" }));
    now = 2_000;
    act(() => client.emitExport({ exportId: "export-1", progress: 0.3, status: "exporting" }));
    expect(result.current.timeRemaining).toBe("About 10 seconds remaining");
  });

  it("shows malformed catalog errors with retry and ignores late loads after dismissal", async () => {
    const client = mockClient();
    vi.mocked(client.listExportProfiles).mockResolvedValueOnce({ profiles: [], recommendedSettings: catalog.recommendedSettings });
    const { result } = renderHook(() => useExport(client));
    act(() => result.current.open("media-1", [clip], null));
    await waitFor(() => expect(result.current.error).toBe("No export formats are available."));
    act(() => result.current.retryProfiles());
    await waitFor(() => expect(result.current.profiles).toHaveLength(2));
    act(() => result.current.dismiss());
    expect(result.current.phase).toBe("closed");
  });
});
