import { annotationLayout } from "../domain/annotation";
import type { AnnotationSettings } from "../domain/types";
import type { PreviewSize } from "./VideoPreview";

type Props = {
  settings: AnnotationSettings;
  label: string;
  mediaWidth: number;
  videoSize: PreviewSize;
};

export function VideoAnnotationOverlay({ settings, label, mediaWidth, videoSize }: Props) {
  const scale = videoSize.width / mediaWidth;
  const layout = annotationLayout(settings.position, settings.marginPx * scale);
  return (
    <div
      className="video-annotation-overlay"
      aria-hidden="true"
      style={{
        width: videoSize.width,
        height: videoSize.height,
        alignItems: layout.alignItems,
        justifyItems: layout.justifyItems,
        paddingTop: layout.paddingTop,
        paddingRight: layout.paddingRight,
        paddingBottom: layout.paddingBottom,
        paddingLeft: layout.paddingLeft,
      }}
    >
      <span
        style={{
          color: settings.color,
          fontFamily: settings.fontFamily,
          fontSize: Math.max(1, settings.fontSizePx * scale),
          fontWeight: settings.bold ? 700 : 400,
          textAlign: layout.textAlign,
        }}
      >
        {label}
      </span>
    </div>
  );
}
