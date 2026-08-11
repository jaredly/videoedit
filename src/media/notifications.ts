import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

export async function sendExportCompleteNotification(destination: string): Promise<void> {
  let permissionGranted = await isPermissionGranted();
  if (!permissionGranted) {
    permissionGranted = await requestPermission() === "granted";
  }
  if (!permissionGranted) return;

  const fileName = destination.split(/[\\/]/).pop() || "Your video";
  sendNotification({
    title: "Export complete",
    body: `${fileName} is ready.`,
  });
}
