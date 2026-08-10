import type { ExportProgress } from "../domain/types";

export type PreviewState =
  | { status: "direct" }
  | { status: "preparing"; exportId: string; progress: number }
  | { status: "proxy" }
  | { status: "failed"; message: string };

export function reducePreviewProgress(
  state: PreviewState,
  event: ExportProgress,
): PreviewState {
  if (state.status !== "preparing" || event.exportId !== state.exportId) return state;
  if (event.status === "completed") return { status: "proxy" };
  if (event.status === "failed") return { status: "failed", message: event.error ?? "Preview failed." };
  if (event.status === "cancelled") return { status: "failed", message: "Preview preparation cancelled." };
  return { ...state, progress: Math.max(state.progress, event.progress) };
}
