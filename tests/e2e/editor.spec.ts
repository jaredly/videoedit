import { expect, test } from "@playwright/test";

test("aligns and scrubs the playhead within a minimum-width clip", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 620 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  await expect(page.getByText("color-bars.mp4")).toBeVisible();

  const track = page.locator(".timeline-track");
  const initialTrackBounds = await track.boundingBox();
  if (!initialTrackBounds) throw new Error("timeline track is not visible");
  await page.mouse.click(
    initialTrackBounds.x + 4,
    initialTrackBounds.y + initialTrackBounds.height / 2,
  );
  await expect(page.getByRole("button", { name: /Split/ })).toBeEnabled();
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((element) => (
    element as HTMLVideoElement
  ).currentTime)).toBeGreaterThan(0);
  const splitTimeSeconds = await video.evaluate((element) => (
    element as HTMLVideoElement
  ).currentTime);
  const totalDurationSeconds = await video.evaluate((element) => (
    element as HTMLVideoElement
  ).duration);
  await page.getByRole("button", { name: /Split/ }).click();

  const firstClip = page.getByLabel("Clip 1, 1x");
  const content = page.locator(".timeline-content");
  const ruler = page.locator(".timeline-ruler");
  const zoom = page.getByRole("slider", { name: "Timeline zoom" });
  let firstClipBounds = await firstClip.boundingBox();
  let playheadBounds = await page.locator(".playhead").boundingBox();
  if (!firstClipBounds || !playheadBounds) throw new Error("short clip geometry is unavailable");
  expect(firstClipBounds.width).toBeCloseTo(16, 1);
  expect(Math.abs(firstClipBounds.x + firstClipBounds.width - playheadBounds.x)).toBeLessThan(2);
  const oneXMetrics = await track.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(oneXMetrics.scrollWidth).toBe(oneXMetrics.clientWidth);
  expect(await content.evaluate((element) => parseFloat((element as HTMLElement).style.width)))
    .toBeCloseTo(oneXMetrics.clientWidth, 5);
  await expect(page.locator(".timeline-tick[data-time-us='1000000']")).toHaveCount(1);

  const firstClipMidpoint = firstClipBounds.x + firstClipBounds.width / 2;
  await page.mouse.click(firstClipMidpoint, firstClipBounds.y + firstClipBounds.height / 2);
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!playheadBounds) throw new Error("short clip playhead is unavailable");
  expect(Math.abs(firstClipMidpoint - playheadBounds.x)).toBeLessThan(2);
  await expect.poll(() => page.locator("video").evaluate((element) => (
    element as HTMLVideoElement
  ).currentTime)).toBeGreaterThan(0.003);
  expect(await page.locator("video").evaluate((element) => (
    element as HTMLVideoElement
  ).currentTime)).toBeLessThan(0.02);

  await page.mouse.click(
    firstClipBounds.x + firstClipBounds.width,
    firstClipBounds.y + firstClipBounds.height / 2,
  );
  await page.getByRole("button", { name: "Zoom timeline in" }).click();
  await expect(zoom).toHaveValue("2");
  firstClipBounds = await firstClip.boundingBox();
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!firstClipBounds || !playheadBounds) throw new Error("zoomed short clip geometry is unavailable");
  expect(firstClipBounds.width).toBeCloseTo(16, 1);
  expect(await content.evaluate((element) => parseFloat((element as HTMLElement).style.width)))
    .toBeCloseTo(oneXMetrics.clientWidth * 2, 5);
  expect(await page.locator(".playhead").evaluate((element) => (
    parseFloat((element as HTMLElement).style.left)
  ))).toBeCloseTo(16, 5);
  expect(Math.abs(firstClipBounds.x + firstClipBounds.width - playheadBounds.x)).toBeLessThan(2);
  expect(await track.evaluate((element) => element.scrollLeft)).toBeCloseTo(0, 1);

  const requestedScrollLeft = Math.min(120, oneXMetrics.clientWidth / 2);
  await track.evaluate((element, scrollLeft) => {
    element.scrollLeft = scrollLeft;
    element.dispatchEvent(new Event("scroll"));
  }, requestedScrollLeft);
  await expect.poll(() => ruler.evaluate((element) => element.scrollLeft))
    .toBeCloseTo(requestedScrollLeft, 1);
  const zoomedTrackBounds = await track.boundingBox();
  if (!zoomedTrackBounds) throw new Error("zoomed timeline track is unavailable");
  const scrolledScrubPosition = zoomedTrackBounds.x + zoomedTrackBounds.width * 0.6;
  await page.mouse.click(scrolledScrubPosition, zoomedTrackBounds.y + zoomedTrackBounds.height / 2);
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!playheadBounds) throw new Error("scrolled timeline playhead is unavailable");
  expect(Math.abs(scrolledScrubPosition - playheadBounds.x)).toBeLessThan(2);

  await zoom.fill("1");
  await expect(zoom).toHaveValue("1");
  firstClipBounds = await firstClip.boundingBox();
  if (!firstClipBounds) throw new Error("restored short clip geometry is unavailable");
  await page.mouse.click(
    firstClipBounds.x + firstClipBounds.width,
    firstClipBounds.y + firstClipBounds.height / 2,
  );
  await page.setViewportSize({ width: 1180, height: 760 });
  firstClipBounds = await firstClip.boundingBox();
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!firstClipBounds || !playheadBounds) throw new Error("resized short clip geometry is unavailable");
  expect(firstClipBounds.width).toBeCloseTo(16, 1);
  expect(Math.abs(firstClipBounds.x + firstClipBounds.width - playheadBounds.x)).toBeLessThan(2);

  const resizedTrackBounds = await track.boundingBox();
  if (!resizedTrackBounds) throw new Error("resized timeline track is unavailable");
  const normalPosition = resizedTrackBounds.x + resizedTrackBounds.width * 0.5;
  await page.mouse.click(normalPosition, resizedTrackBounds.y + resizedTrackBounds.height / 2);
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!playheadBounds) throw new Error("resized timeline playhead is unavailable");
  expect(Math.abs(normalPosition - playheadBounds.x)).toBeLessThan(2);

  await track.evaluate((element) => {
    element.scrollLeft = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await page.mouse.click(
    resizedTrackBounds.x + 1,
    resizedTrackBounds.y + resizedTrackBounds.height / 2,
  );
  await zoom.fill("128");
  await expect(zoom).toHaveValue("128");
  const highZoomContentWidth = await content.evaluate((element) => (
    parseFloat((element as HTMLElement).style.width)
  ));
  const highZoomFirstClipWidth = await firstClip.evaluate((element) => (
    element.getBoundingClientRect().width
  ));
  const expectedNaturalWidth = highZoomContentWidth * splitTimeSeconds / totalDurationSeconds;
  expect(expectedNaturalWidth).toBeGreaterThan(16);
  expect(Math.abs(highZoomFirstClipWidth - expectedNaturalWidth)).toBeLessThan(1);
  expect(Math.abs(highZoomFirstClipWidth - 16 * 128)).toBeGreaterThan(1);
  const tenthSecondTick = page.locator(".timeline-tick[data-time-us='100000']");
  await expect(tenthSecondTick).toHaveCount(1);
  await expect(tenthSecondTick.locator(".timeline-tick-label")).toHaveText("00:00.1");
  const tenthSecondPosition = await tenthSecondTick.evaluate((element) => (
    parseFloat((element as HTMLElement).style.left)
  ));
  const expectedTenthSecondPosition = splitTimeSeconds >= 0.1
    ? highZoomFirstClipWidth * 0.1 / splitTimeSeconds
    : highZoomFirstClipWidth
      + (highZoomContentWidth - highZoomFirstClipWidth)
        * (0.1 - splitTimeSeconds) / (totalDurationSeconds - splitTimeSeconds);
  expect(Math.abs(tenthSecondPosition - expectedTenthSecondPosition)).toBeLessThan(1);
  const highZoomTrackBounds = await track.boundingBox();
  if (!highZoomTrackBounds) throw new Error("high-zoom timeline track is unavailable");
  await track.evaluate((element, scrollLeft) => {
    element.scrollLeft = scrollLeft;
    element.dispatchEvent(new Event("scroll"));
  }, Math.max(0, tenthSecondPosition - highZoomTrackBounds.width / 2));
  const tenthSecondTickBounds = await tenthSecondTick.boundingBox();
  if (!tenthSecondTickBounds) throw new Error("tenth-second tick is unavailable");
  await page.mouse.click(
    tenthSecondTickBounds.x,
    highZoomTrackBounds.y + highZoomTrackBounds.height / 2,
  );
  playheadBounds = await page.locator(".playhead").boundingBox();
  if (!playheadBounds) throw new Error("high-zoom playhead is unavailable");
  expect(Math.abs(tenthSecondTickBounds.x - playheadBounds.x)).toBeLessThan(2);
  expect(Math.abs(await page.locator(".playhead").evaluate((element) => (
    parseFloat((element as HTMLElement).style.left)
  )) - tenthSecondPosition)).toBeLessThan(0.1);
});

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
  await expect(speedInput).toHaveAttribute("max", "128");
  await expect(page.getByText("Audio is dropped above 8x.")).toBeVisible();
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

test("saves edits and reloads the in-memory demo project", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  const track = page.locator(".timeline-track");
  const bounds = await track.boundingBox();
  if (!bounds) throw new Error("timeline track is not visible");
  await page.mouse.click(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
  await page.getByRole("button", { name: /Split/ }).click();
  await page.getByLabel("Clip 2, 1x").click({ button: "right" });
  await page.getByRole("spinbutton", { name: "Speed multiplier" }).fill("1.25");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByLabel("Clip 2, 1.25x")).toBeVisible();

  await page.keyboard.press("Meta+s");
  await expect(page.locator(".file-title")).toHaveAttribute(
    "title",
    "color-bars.videoedit / color-bars.mp4",
  );
  await page.getByRole("button", { name: "4x" }).click();
  await expect(page.locator(".file-title")).toHaveAttribute(
    "title",
    "color-bars.videoedit * / color-bars.mp4",
  );

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Open project").click();
  await expect(page.getByLabel("Clip 2, 1.25x")).toBeVisible();
  await expect(page.getByLabel("Clip 2, 4x")).toHaveCount(0);
  await expect(page.getByLabel("Undo")).toBeDisabled();
  await expect(page.locator(".file-title")).toHaveAttribute(
    "title",
    "color-bars.videoedit / color-bars.mp4",
  );
});

test("accepts 128x clips and applies the audio cutoff", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  const video = page.getByLabel("Video preview").locator("video");

  await page.getByLabel("Clip 1, 1x").click({ button: "right" });
  const speedInput = page.getByRole("spinbutton", { name: "Speed multiplier" });
  await speedInput.fill("128");
  await speedInput.press("Enter");
  await expect(page.getByLabel("Clip 1, 128x")).toBeVisible();
  await expect(video).toHaveJSProperty("muted", true);

  await page.getByLabel("Clip 1, 128x").click({ button: "right" });
  await page.getByRole("spinbutton", { name: "Speed multiplier" }).fill("8");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByLabel("Clip 1, 8x")).toBeVisible();
  await expect(video).toHaveJSProperty("playbackRate", 8);
  await expect(video).toHaveJSProperty("muted", false);
});

test("shows export progress and completion at normal size", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  await page.getByLabel("Clip 1, 1x").click({ button: "right" });
  await expect(page.getByRole("dialog", { name: "Clip speed" })).toBeVisible();
  await expect(page.getByText("Audio is dropped above 8x.")).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveScreenshot("speed-dialog-normal.png", {
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Export" }).click();
  const exportDialog = page.getByRole("dialog", { name: "Export video" });
  await expect(exportDialog).toBeVisible();
  await expect(page.getByLabel("Format")).toHaveValue("avfoundation.h264-mov");
  await expect(page.getByRole("button", { name: "Max 60 fps" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-config-normal.png", {
    animations: "disabled",
  });
  await page.setViewportSize({ width: 900, height: 620 });
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-config-minimum.png", {
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.getByLabel("Format").selectOption("avfoundation.hevc-mp4");
  await expect(exportDialog).toContainText(".mp4");
  await page.getByRole("button", { name: "Export..." }).click();
  await expect(page.getByText("Estimating time remaining...")).toBeVisible();
  await expect(page.getByText(/^About \d+ seconds remaining$/)).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-progress-normal.png", {
    animations: "disabled",
  });
  await page.setViewportSize({ width: 900, height: 620 });
  await expect(page.getByText(/^About \d+ seconds remaining$/)).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-progress-minimum.png", {
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1180, height: 760 });
  await expect(page.getByText("Export complete")).toBeVisible();
  await expect(page.getByText(/remaining|Finishing export/)).toHaveCount(0);
  await expect(page.locator(".app-shell")).toHaveScreenshot("export-complete.png", {
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Export another" }).click();
  await expect(page.getByLabel("Format")).toHaveValue("avfoundation.hevc-mp4");
});

test("configures, previews, and reloads a video annotation", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 620 });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Open video" }).click();
  const video = page.getByLabel("Video preview").locator("video");
  await expect(video).toHaveJSProperty("readyState", 4);

  await page.getByRole("button", { name: "Add annotation" }).click();
  const dialog = page.getByRole("dialog", { name: "Add annotation" });
  await expect(dialog).toBeVisible();
  const dialogBounds = await dialog.boundingBox();
  if (!dialogBounds) throw new Error("annotation dialog geometry is unavailable");
  expect(dialogBounds.x).toBeGreaterThanOrEqual(0);
  expect(dialogBounds.y).toBeGreaterThanOrEqual(0);
  expect(dialogBounds.x + dialogBounds.width).toBeLessThanOrEqual(900);
  expect(dialogBounds.y + dialogBounds.height).toBeLessThanOrEqual(620);
  await expect(page.locator(".app-shell")).toHaveScreenshot("annotation-dialog-minimum.png", {
    animations: "disabled",
  });

  await page.getByRole("spinbutton", { name: "Font size" }).fill("36");
  await page.getByLabel("Color", { exact: true }).fill("#7fd1b9");
  await page.getByRole("button", { name: "Top left" }).click();
  await page.getByRole("spinbutton", { name: "Edge margin" }).fill("12");
  await page.getByRole("button", { name: "Apply" }).click();
  const overlay = page.locator(".video-annotation-overlay");
  await expect(overlay).toContainText("1x | 00:00");
  await expect(overlay).toHaveCSS("pointer-events", "none");
  let videoBounds = await video.boundingBox();
  let overlayBounds = await overlay.boundingBox();
  if (!videoBounds || !overlayBounds) throw new Error("annotation overlay geometry is unavailable");
  expect(Math.abs(videoBounds.x - overlayBounds.x)).toBeLessThan(1);
  expect(Math.abs(videoBounds.y - overlayBounds.y)).toBeLessThan(1);
  expect(Math.abs(videoBounds.width - overlayBounds.width)).toBeLessThan(1);
  expect(Math.abs(videoBounds.height - overlayBounds.height)).toBeLessThan(1);

  const track = page.locator(".timeline-track");
  const trackBounds = await track.boundingBox();
  if (!trackBounds) throw new Error("timeline geometry is unavailable");
  await page.mouse.click(
    trackBounds.x + trackBounds.width * 0.76,
    trackBounds.y + trackBounds.height / 2,
  );
  await expect(overlay).toContainText("1x | 00:03");

  await video.evaluate((element) => element.dispatchEvent(new Event("error")));
  await expect(video).toHaveAttribute("src", /proxy=1/);
  await expect(overlay).toContainText("1x | 00:03");

  await page.setViewportSize({ width: 1180, height: 760 });
  await page.getByRole("button", { name: "Edit annotation" }).click();
  await page.getByRole("button", { name: "Center", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveScreenshot("annotation-dialog-center.png", {
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(overlay).toHaveCSS("align-items", "center");
  await expect(overlay).toHaveCSS("justify-items", "center");
  videoBounds = await video.boundingBox();
  overlayBounds = await overlay.boundingBox();
  if (!videoBounds || !overlayBounds) throw new Error("resized annotation geometry is unavailable");
  expect(Math.abs(videoBounds.width - overlayBounds.width)).toBeLessThan(1);
  expect(Math.abs(videoBounds.height - overlayBounds.height)).toBeLessThan(1);

  await page.keyboard.press("Meta+s");
  await expect(page.locator(".file-title")).toHaveAttribute(
    "title",
    "color-bars.videoedit / color-bars.mp4",
  );
  await page.getByRole("button", { name: "Edit annotation" }).click();
  await page.getByRole("button", { name: "Remove annotation" }).click();
  await expect(page.getByRole("button", { name: "Add annotation" })).toBeVisible();
  page.once("dialog", (replacement) => replacement.accept());
  await page.getByLabel("Open project").click();
  await expect(page.getByRole("button", { name: "Edit annotation" })).toBeVisible();
  await expect(page.locator(".video-annotation-overlay")).toContainText("1x | 00:00");
});
