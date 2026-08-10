import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { MAX_AUDIO_SPEED } from "../domain/speed";
import { outputDurationUs, outputToSource, sourceToOutput } from "../domain/time";
import type { Clip } from "../domain/types";

const UI_UPDATE_INTERVAL_MS = 1000 / 30;

function applyPlaybackRate(video: HTMLVideoElement, speed: number): boolean {
  if (Math.abs(video.playbackRate - speed) <= 0.001) return true;
  try {
    video.playbackRate = speed;
    return Math.abs(video.playbackRate - speed) <= 0.001;
  } catch {
    return false;
  }
}

export function useEditedPlayback(
  videoRef: RefObject<HTMLVideoElement | null>,
  clips: Clip[],
  mediaId: string | null = null,
) {
  const [playheadUs, setPlayheadUs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const durationUs = outputDurationUs(clips);
  const clipsRef = useRef(clips);
  const playheadRef = useRef(playheadUs);
  const lastUiUpdateRef = useRef(0);
  clipsRef.current = clips;

  const publishPlayhead = useCallback((timeUs: number, force = false) => {
    playheadRef.current = timeUs;
    const now = performance.now();
    if (!force && now - lastUiUpdateRef.current < UI_UPDATE_INTERVAL_MS) return;
    lastUiUpdateRef.current = now;
    setPlayheadUs((current) => current === timeUs ? current : timeUs);
  }, []);

  const applyRate = useCallback((video: HTMLVideoElement, speed: number) => {
    video.muted = speed > MAX_AUDIO_SPEED;
    if (applyPlaybackRate(video, speed)) return true;
    video.pause();
    setPlaying(false);
    return false;
  }, []);

  const seek = useCallback((outputTimeUs: number) => {
    const mapped = outputToSource(clipsRef.current, outputTimeUs);
    const video = videoRef.current;
    const clamped = Math.max(0, Math.min(outputTimeUs, outputDurationUs(clipsRef.current)));
    publishPlayhead(clamped, true);
    if (mapped && video) {
      applyRate(video, mapped.clip.speed);
      const sourceTime = mapped.sourceTimeUs / 1_000_000;
      if (Math.abs(video.currentTime - sourceTime) > 0.001) video.currentTime = sourceTime;
    }
  }, [applyRate, publishPlayhead, videoRef]);

  const synchronize = useCallback((mediaTime?: number) => {
    const video = videoRef.current;
    if (!video) return;
    const sourceUs = Math.round((mediaTime ?? video.currentTime) * 1_000_000);
    const mapped = sourceToOutput(clipsRef.current, sourceUs);
    if (mapped) {
      if (!applyRate(video, mapped.clip.speed)) return;
      publishPlayhead(mapped.outputTimeUs);
      return;
    }
    const next = clipsRef.current.find((clip) => clip.sourceStartUs > sourceUs);
    if (next) {
      const nextTime = next.sourceStartUs / 1_000_000;
      if (Math.abs(video.currentTime - nextTime) > 0.001) video.currentTime = nextTime;
      if (!applyRate(video, next.speed)) return;
      const output = sourceToOutput(clipsRef.current, next.sourceStartUs);
      if (output) publishPlayhead(output.outputTimeUs, true);
    } else {
      video.pause();
      setPlaying(false);
      publishPlayhead(outputDurationUs(clipsRef.current), true);
    }
  }, [applyRate, publishPlayhead, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const synchronizeFromElement = () => synchronize();
    video.addEventListener("timeupdate", synchronizeFromElement);
    video.addEventListener("ended", synchronizeFromElement);
    return () => {
      video.removeEventListener("timeupdate", synchronizeFromElement);
      video.removeEventListener("ended", synchronizeFromElement);
    };
  }, [synchronize, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    let handle = 0;
    let frameHandle = 0;
    let stopped = false;
    if ("requestVideoFrameCallback" in video) {
      const frame: VideoFrameRequestCallback = (_now, metadata) => {
        synchronize(metadata.mediaTime);
        if (!stopped) frameHandle = video.requestVideoFrameCallback(frame);
      };
      frameHandle = video.requestVideoFrameCallback(frame);
    } else {
      const frame = () => {
        synchronize();
        if (!stopped) handle = requestAnimationFrame(frame);
      };
      handle = requestAnimationFrame(frame);
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(handle);
      if (frameHandle && "cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(frameHandle);
    };
  }, [playing, synchronize, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
    setPlaying(false);
    lastUiUpdateRef.current = 0;
    seek(0);
  }, [mediaId, seek, videoRef]);

  useEffect(() => {
    if (playheadRef.current > durationUs) seek(durationUs);
    else seek(playheadRef.current);
  }, [clips, durationUs, seek]);

  const toggle = useCallback(async () => {
    const video = videoRef.current;
    if (!video || clipsRef.current.length === 0) return;
    if (!video.paused) {
      video.pause();
      setPlaying(false);
      return;
    }
    if (playheadRef.current >= outputDurationUs(clipsRef.current)) seek(0);
    const mapped = outputToSource(clipsRef.current, playheadRef.current);
    if (mapped && !applyRate(video, mapped.clip.speed)) return;
    try {
      await video.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }, [applyRate, seek, videoRef]);

  return { playheadUs, durationUs, playing, seek, toggle };
}
