import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Clip } from "../domain/types";
import { useEditedPlayback } from "./useEditedPlayback";

describe("useEditedPlayback", () => {
  it("sets a fractional playback rate once and uses frame media time for synchronization", async () => {
    let now = 100;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const video = document.createElement("video");
    let currentTime = 0;
    let playbackRate = 1;
    let paused = true;
    let frameCallback: VideoFrameRequestCallback | undefined;
    const setPlaybackRate = vi.fn((speed: number) => { playbackRate = speed; });

    Object.defineProperties(video, {
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (time: number) => { currentTime = time; },
      },
      playbackRate: {
        configurable: true,
        get: () => playbackRate,
        set: setPlaybackRate,
      },
      paused: { configurable: true, get: () => paused },
      play: {
        configurable: true,
        value: vi.fn(async () => { paused = false; }),
      },
      pause: {
        configurable: true,
        value: vi.fn(() => { paused = true; }),
      },
      requestVideoFrameCallback: {
        configurable: true,
        value: vi.fn((callback: VideoFrameRequestCallback) => {
          frameCallback = callback;
          return 1;
        }),
      },
      cancelVideoFrameCallback: { configurable: true, value: vi.fn() },
    });

    const clips: Clip[] = [{
      id: "fast",
      sourceStartUs: 0,
      sourceEndUs: 4_000_000,
      speed: 1.25,
    }];
    const videoRef = { current: video };
    const { result } = renderHook(() => useEditedPlayback(videoRef, clips));

    await act(async () => { await result.current.toggle(); });
    now = 140;
    act(() => {
      frameCallback?.(performance.now(), { mediaTime: 0.4 } as VideoFrameCallbackMetadata);
    });
    now = 141;
    act(() => {
      frameCallback?.(performance.now(), { mediaTime: 0.8 } as VideoFrameCallbackMetadata);
    });

    expect(setPlaybackRate).toHaveBeenCalledTimes(1);
    expect(setPlaybackRate).toHaveBeenCalledWith(1.25);
    expect(result.current.playheadUs).toBe(320_000);
  });

  it("mutes clips above 8x and restores audio for a later eligible clip", () => {
    const video = document.createElement("video");
    let currentTime = 0;
    let playbackRate = 1;
    let muted = false;
    Object.defineProperties(video, {
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => { currentTime = value; },
      },
      playbackRate: {
        configurable: true,
        get: () => playbackRate,
        set: (value: number) => { playbackRate = value; },
      },
      muted: {
        configurable: true,
        get: () => muted,
        set: (value: boolean) => { muted = value; },
      },
      paused: { configurable: true, get: () => true },
      pause: { configurable: true, value: vi.fn() },
    });
    const clips: Clip[] = [
      {
        id: "cutoff",
        sourceStartUs: 0,
        sourceEndUs: 1_000_000,
        speed: 8,
      },
      {
        id: "silent",
        sourceStartUs: 1_000_000,
        sourceEndUs: 2_000_000,
        speed: 8.01,
      },
      {
        id: "restored",
        sourceStartUs: 2_000_000,
        sourceEndUs: 3_000_000,
        speed: 2,
      },
    ];
    const videoRef = { current: video };
    const { result } = renderHook(() => useEditedPlayback(videoRef, clips));

    expect(playbackRate).toBe(8);
    expect(muted).toBe(false);
    act(() => result.current.seek(125_000));
    expect(playbackRate).toBe(8.01);
    expect(muted).toBe(true);
    act(() => result.current.seek(249_844));
    expect(playbackRate).toBe(2);
    expect(muted).toBe(false);
  });

  it("pauses cleanly when the media element rejects a playback rate", () => {
    const video = document.createElement("video");
    const pause = vi.fn();
    const play = vi.fn(async () => undefined);
    Object.defineProperties(video, {
      currentTime: { configurable: true, get: () => 0, set: vi.fn() },
      playbackRate: {
        configurable: true,
        get: () => 1,
        set: () => { throw new DOMException("Unsupported rate", "NotSupportedError"); },
      },
      pause: { configurable: true, value: pause },
      play: { configurable: true, value: play },
    });

    const clips: Clip[] = [{
      id: "too-fast",
      sourceStartUs: 0,
      sourceEndUs: 4_000_000,
      speed: 128,
    }];
    const videoRef = { current: video };
    const { result } = renderHook(() => useEditedPlayback(videoRef, clips));

    expect(pause).toHaveBeenCalled();
    expect(result.current.playing).toBe(false);
    act(() => { void result.current.toggle(); });
    expect(play).not.toHaveBeenCalled();
  });

  it("resets playback and seeks to the first restored clip for a new media identity", () => {
    const video = document.createElement("video");
    let currentTime = 0;
    let playbackRate = 1;
    Object.defineProperties(video, {
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => { currentTime = value; },
      },
      playbackRate: {
        configurable: true,
        get: () => playbackRate,
        set: (value: number) => { playbackRate = value; },
      },
      pause: { configurable: true, value: vi.fn() },
    });
    const first: Clip[] = [{ id: "a", sourceStartUs: 0, sourceEndUs: 2_000_000, speed: 1 }];
    const restored: Clip[] = [{ id: "b", sourceStartUs: 1_000_000, sourceEndUs: 2_000_000, speed: 2 }];
    const videoRef = { current: video };
    const { result, rerender } = renderHook(
      ({ clips, mediaId }) => useEditedPlayback(videoRef, clips, mediaId),
      { initialProps: { clips: first, mediaId: "media-a" } },
    );

    act(() => result.current.seek(1_000_000));
    expect(result.current.playheadUs).toBe(1_000_000);
    rerender({ clips: restored, mediaId: "media-b" });
    expect(result.current.playheadUs).toBe(0);
    expect(currentTime).toBe(1);
    expect(playbackRate).toBe(2);
  });
});
