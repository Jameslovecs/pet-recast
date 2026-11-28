import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [],
  outside = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => {
  if (/^https?:/.test(r.url()) && !r.url().startsWith("http://127.0.0.1:8765/"))
    outside.push(r.url());
});
try {
  await page.goto("http://127.0.0.1:8765/");
  await page.waitForFunction(() =>
    document.querySelector("#engineTitle").textContent.includes("已就绪"),
  );
  await page.locator("#fileA").setInputFiles("tests/fixtures/cat-demo.webm");
  await page
    .locator("#fileB")
    .setInputFiles(
      process.env.TEST_REFERENCE || "tests/fixtures/reference.png",
    );
  await page.waitForFunction(
    () => !document.querySelector("#analyze").disabled,
  );
  await page.locator("#analyze").click();
  await page.locator("#review").waitFor({ timeout: 120000 });
  await page.screenshot({ path: ".local/qa/review.png", fullPage: true });
  assert(await page.locator("#render").isDisabled());
  await page.locator("#accept").check();
  await page.locator("#render").click();
  await page.locator("#result").waitFor({ timeout: 120000 });
  await page.waitForFunction(
    () => document.querySelector("#output").readyState >= 2,
  );
  const metadata = await page.locator("#output").evaluate(async (v) => {
    await v.play();
    await new Promise((r) => setTimeout(r, 500));
    v.pause();
    return {
      duration: v.duration,
      width: v.videoWidth,
      height: v.videoHeight,
      time: v.currentTime,
    };
  });
  assert(metadata.time > 0 && metadata.duration > 5);
  const download = page.waitForEvent("download");
  await page.locator("#download").click();
  await (await download).saveAs(".local/qa/local-replacement.mp4");
  await page.screenshot({ path: ".local/qa/result.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: ".local/qa/mobile.png", fullPage: true });
  assert.equal(errors.length, 0);
  assert.equal(outside.length, 0);
  await writeFile(
    ".local/qa/local-ui-report.json",
    JSON.stringify(
      {
        metadata,
        errors,
        outside,
        checks: [
          "model ready",
          "upload A + B",
          "actual local segmentation",
          "review gate",
          "actual render",
          "download",
          "decoded MP4 playback",
          "390px no overflow",
          "no external requests",
        ],
        note: "A is original synthetic cat video; B cropped from user-provided screenshot. Does not validate original orange-cat video or pose reconstruction.",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(metadata));
} finally {
  await browser.close();
}
