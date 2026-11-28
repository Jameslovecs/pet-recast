import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const base = process.env.TEST_URL || "http://127.0.0.1:8765/";
await mkdir("artifacts", { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [],
  external = [];
let checks = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => {
  if (/^https?:/.test(r.url()) && !r.url().startsWith(new URL(base).origin))
    external.push(r.url());
});
const ok = (name, value) => {
  assert.ok(value, name);
  checks.push(name);
  console.log("PASS", name);
};
async function waitVisible(id) {
  await page.locator(id).waitFor({ state: "visible", timeout: 25000 });
}
async function exportVideo(name) {
  await page.locator("#generate").click();
  await waitVisible("#result");
  const downloaded = page.waitForEvent("download");
  await page.locator("#download").click();
  const d = await downloaded;
  await d.saveAs(`artifacts/${name}.webm`);
  await page.waitForFunction(
    () => document.querySelector("#output").readyState >= 2,
  );
  const stats = await page.locator("#output").evaluate(async (v) => {
    await v.play();
    await new Promise((r) => setTimeout(r, 350));
    v.pause();
    return {
      w: v.videoWidth,
      h: v.videoHeight,
      d: v.duration,
      t: v.currentTime,
    };
  });
  ok(
    `${name}: exported video decodes and plays`,
    stats.w > 0 && stats.h > 0 && stats.t > 0,
  );
  ok(
    `${name}: finite duration metadata`,
    Number.isFinite(stats.d) && stats.d >= 3 && stats.d <= 8.1,
  );
  return stats;
}
try {
  await page.goto(base);
  ok(
    "initial generation disabled",
    await page.locator("#generate").isDisabled(),
  );
  await page.screenshot({ path: "artifacts/desktop.png", fullPage: true });
  await page.locator("#aiInfo").click();
  ok(
    "AI capability explicitly unavailable",
    await page.locator("#aiDialog").isVisible(),
  );
  await page.locator("#ackDialog").click();
  await page.locator("#demo").click();
  ok("demo ready", await page.locator("#generate").isEnabled());
  await exportVideo("dog-demo");
  await page.locator("#species").selectOption("cat");
  await exportVideo("cat-demo");
  await page.locator("#species").selectOption("hamster");
  await exportVideo("hamster-demo");
  await page.locator("#generate").click();
  await page.locator("#cancel").click();
  await page.waitForFunction(() => !document.querySelector("#generate").hidden);
  ok(
    "cancel does not deliver fake output",
    await page.locator("#result").isHidden(),
  );
  await page.locator("#reset").click();
  ok(
    "reset clears inputs and output",
    (await page.locator("#generate").isDisabled()) &&
      (await page.locator("#result").isHidden()),
  );
  // Create an original reference PNG in the browser, never use personal files.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 180;
    c.height = 220;
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 180, 220);
    x.fillStyle = "#d69f63";
    x.beginPath();
    x.ellipse(90, 125, 55, 70, 0, 0, 7);
    x.fill();
    x.fillStyle = "#4d3320";
    x.beginPath();
    x.ellipse(48, 60, 15, 35, -0.4, 0, 7);
    x.ellipse(132, 60, 15, 35, 0.4, 0, 7);
    x.fill();
    x.fillStyle = "#222";
    x.fillRect(65, 83, 8, 8);
    x.fillRect(107, 83, 8, 8);
    return c.toDataURL().split(",")[1];
  });
  await writeFile("artifacts/reference.png", Buffer.from(png, "base64"));
  await page.locator("#fileA").setInputFiles("artifacts/dog-demo.webm");
  await waitVisible("#infoA");
  ok(
    "uploaded video A metadata",
    /960/.test(await page.locator("#clipMeta").textContent()),
  );
  await page.locator("#fileB").setInputFiles("artifacts/reference.png");
  await waitVisible("#infoB");
  ok(
    "photo B upload enables export",
    await page.locator("#generate").isEnabled(),
  );
  await page.locator("#mask").selectOption("chroma");
  await page.locator("#size").fill("44");
  await page.locator("#preview").click({ position: { x: 330, y: 200 } });
  await page.locator("#endPos").click();
  await page.locator("#preview").click({ position: { x: 410, y: 230 } });
  await exportVideo("photo-composite");
  await page.locator("#fileB").setInputFiles("artifacts/cat-demo.webm");
  await page.waitForFunction(() =>
    document.querySelector("#infoB").textContent.includes("cat-demo"),
  );
  await page.locator("#mask").selectOption("ellipse");
  await page.locator("#flip").check();
  await exportVideo("video-composite");
  await page
    .locator("#fileA")
    .setInputFiles({
      name: "wrong.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not a video"),
    });
  await waitVisible("#error");
  ok(
    "wrong file type is rejected",
    /视频 A/.test(await page.locator("#error").textContent()),
  );
  await page
    .locator("#fileB")
    .setInputFiles({
      name: "corrupt.png",
      mimeType: "image/png",
      buffer: Buffer.from("bad"),
    });
  await page.waitForFunction(() =>
    document.querySelector("#error").textContent.includes("解码"),
  );
  ok("corrupt media error", true);
  await page.locator("#reset").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#demo").click();
  await page.screenshot({ path: "artifacts/mobile.png", fullPage: true });
  ok(
    "390px layout has no horizontal overflow",
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await exportVideo("mobile-demo");
  ok(
    "mobile result and download visible",
    await page.locator("#download").isVisible(),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "artifacts/result.png", fullPage: true });
  ok("no uncaught JavaScript errors", errors.length === 0);
  ok("no external requests or uploads", external.length === 0);
  await writeFile(
    "artifacts/test-report.json",
    JSON.stringify(
      {
        base,
        checks,
        errors,
        external,
        passed: checks.length,
        date: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
