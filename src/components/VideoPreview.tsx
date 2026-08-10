import { LoaderCircle, VideoOff, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PreviewState } from "../media/previewController";
import type { AnnotationSettings } from "../domain/types";
import { VideoAnnotationOverlay } from "./VideoAnnotationOverlay";

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>;
  src: string;
  mediaWidth: number;
  mediaHeight: number;
  preview: PreviewState;
  annotation: AnnotationSettings | null;
  annotationLabel: string | null;
  onDecodeError: () => void;
  onCancelPreview: () => void;
};

export type PreviewSize = { width: number; height: number };

export function containedPreviewSize(
  containerWidth: number,
  containerHeight: number,
  mediaWidth: number,
  mediaHeight: number,
): PreviewSize | null {
  if ([containerWidth, containerHeight, mediaWidth, mediaHeight].some((value) => !Number.isFinite(value) || value <= 0)) {
    return null;
  }
  const scale = Math.min(containerWidth / mediaWidth, containerHeight / mediaHeight);
  return {
    width: Math.max(1, Math.round(mediaWidth * scale)),
    height: Math.max(1, Math.round(mediaHeight * scale)),
  };
}

export function VideoPreview({
  videoRef,
  src,
  mediaWidth,
  mediaHeight,
  preview,
  annotation,
  annotationLabel,
  onDecodeError,
  onCancelPreview,
}: Props) {
  const stageRef = useRef<HTMLElement>(null);
  const [videoSize, setVideoSize] = useState<PreviewSize | null>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const updateSize = () => {
      const next = containedPreviewSize(stage.clientWidth, stage.clientHeight, mediaWidth, mediaHeight);
      setVideoSize((current) => (
        current?.width === next?.width && current?.height === next?.height ? current : next
      ));
    };
    updateSize();
    if (!("ResizeObserver" in window)) return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [mediaHeight, mediaWidth]);

  return (
    <section ref={stageRef} className="preview-stage" aria-label="Video preview">
      <video
        ref={videoRef}
        src={src}
        preload="auto"
        onError={onDecodeError}
        playsInline
        style={videoSize ? { width: videoSize.width, height: videoSize.height } : { visibility: "hidden" }}
      />
      {videoSize && annotation && annotationLabel && (
        <VideoAnnotationOverlay
          settings={annotation}
          label={annotationLabel}
          mediaWidth={mediaWidth}
          videoSize={videoSize}
        />
      )}
      {preview.status === "preparing" && (
        <div className="preview-status" role="status">
          <LoaderCircle className="spin" size={24} />
          <span>Preparing preview</span>
          <progress value={preview.progress} max={1} />
          <button className="icon-button" onClick={onCancelPreview} title="Cancel preview" aria-label="Cancel preview"><X size={17} /></button>
        </div>
      )}
      {preview.status === "failed" && (
        <div className="preview-status error" role="alert"><VideoOff size={24} /><span>{preview.message}</span></div>
      )}
    </section>
  );
}
