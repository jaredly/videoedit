import { beforeEach, describe, expect, it, vi } from "vitest";

const notificationPlugin = vi.hoisted(() => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-notification", () => notificationPlugin);

import { sendExportCompleteNotification } from "./notifications";

describe("sendExportCompleteNotification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requests permission and announces the exported file", async () => {
    notificationPlugin.isPermissionGranted.mockResolvedValue(false);
    notificationPlugin.requestPermission.mockResolvedValue("granted");

    await sendExportCompleteNotification("/tmp/field-recording-edited.mp4");

    expect(notificationPlugin.requestPermission).toHaveBeenCalledOnce();
    expect(notificationPlugin.sendNotification).toHaveBeenCalledWith({
      title: "Export complete",
      body: "field-recording-edited.mp4 is ready.",
    });
  });

  it("does not send a notification when permission is denied", async () => {
    notificationPlugin.isPermissionGranted.mockResolvedValue(false);
    notificationPlugin.requestPermission.mockResolvedValue("denied");

    await sendExportCompleteNotification("/tmp/output.mp4");

    expect(notificationPlugin.sendNotification).not.toHaveBeenCalled();
  });
});
