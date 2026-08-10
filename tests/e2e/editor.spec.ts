import { expect, test } from "@playwright/test";

test("edits a demo video at the minimum editor size", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 620 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  await expect(page.getByText("color-bars.mp4")).toBeVisible();
  const previewStage = page.getByLabel("Video preview");
  const video = previewStage.locator("video");
  await expect(video).toHaveJSProperty("readyState", 4);
  const previewBounds = await previewStage.boundingBox();
  const videoBounds = await video.boundingBox();
  if (!previewBounds || !videoBounds) throw new Error("video preview geometry is unavailable");
  expect(Math.abs(
    previewBounds.x + previewBounds.width / 2 - (videoBounds.x + videoBounds.width / 2),
  )).toBeLessThan(2);
  expect(Math.abs(
    previewBounds.y + previewBounds.height / 2 - (videoBounds.y + videoBounds.height / 2),
  )).toBeLessThan(2);
  expect(videoBounds.width / videoBounds.height).toBeCloseTo(320 / 180, 2);

  const track = page.locator(".timeline-track");
  const bounds = await track.boundingBox();
  if (!bounds) throw new Error("timeline track is not visible");
  await page.mouse.click(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(1.8);
  await page.getByRole("button", { name: /Split/ }).click();

  const unmodifiedClipBounds = await page.getByLabel("Clip 2, 1x").boundingBox();
  await page.getByLabel("Clip 2, 1x").click({ button: "right" });
  const speedDialog = page.getByRole("dialog", { name: "Clip speed" });
  await expect(speedDialog).toBeVisible();
  const speedInput = page.getByRole("spinbutton", { name: "Speed multiplier" });
  await expect(speedInput).toBeFocused();
  await expect(speedInput).toHaveValue("1");
  await expect(page.locator(".app-shell")).toHaveScreenshot("speed-dialog-minimum.png", {
    animations: "disabled",
  });
  await speedInput.fill("1.25");
  await speedInput.press("Enter");
  const customClip = page.getByLabel("Clip 2, 1.25x");
  await expect(customClip).toBeVisible();

  const customClipBounds = await customClip.boundingBox();
  if (!unmodifiedClipBounds || !customClipBounds) throw new Error("custom clip geometry is unavailable");
  expect(customClipBounds.width).toBeLessThan(unmodifiedClipBounds.width);

  const firstClipBounds = await page.getByLabel("Clip 1, 1x").boundingBox();
  const playheadBounds = await page.locator(".playhead").boundingBox();
  if (!firstClipBounds || !playheadBounds) throw new Error("edited timeline geometry is unavailable");
  expect(Math.abs(firstClipBounds.x + firstClipBounds.width - playheadBounds.x)).toBeLessThan(2);

  await expect(page.locator(".app-shell")).toHaveScreenshot("editor-minimum.png", {
    animations: "disabled",
  });

  const fastStart = await video.evaluate((element) => (element as HTMLVideoElement).currentTime);
  await page.getByRole("button", { name: "Play" }).click();
  await expect(video).toHaveJSProperty("playbackRate", 1.25);
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
  ).toBeGreaterThan(fastStart + 0.3);
});

test("shows export progress and completion at normal size", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  await page.getByLabel("Clip 1, 1x").click({ button: "right" });
  await expect(page.getByRole("dialog", { name: "Clip speed" })).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveScreenshot("speed-dialog-normal.png", {
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Export complete")).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-complete.png", {
    animations: "disabled",
  });
});
