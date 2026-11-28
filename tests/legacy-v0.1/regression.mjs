import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFile, rm } from "node:fs/promises";
const base = process.env.TEST_URL || "http://127.0.0.1:8765/";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
const checks = [];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const ok = (name, value) => {
  assert.ok(value, name);
  checks.push(name);
  console.log("PASS", name);
};
try {
  await page.goto(base);
  await page.locator("#fileA").setInputFiles("artifacts/dog-demo.webm");
  await page.locator("#infoA").waitFor();
  await page.locator("#fileB").setInputFiles("artifacts/reference.png");
  await page.locator("#infoB").waitFor();
  await page.locator("#timeline").fill("2");
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.querySelector("#generate").click();
    document.querySelector("#cancel").click();
  });
  await page.waitForFunction(() => !document.querySelector("#generate").hidden);
  ok(
    "cancel during initial seek unlocks and yields no output",
    await page.locator("#result").isHidden(),
  );
  await page.locator("#size").fill("70");
  await page.locator("#generate").click();
  await page.locator("#result").waitFor({ timeout: 20000 });
  await page.waitForFunction(
    () =>
      document.querySelector("#output").readyState >= 2 &&
      document.querySelector("#originalResult").readyState >= 2,
  );
  const diff = await page.evaluate(async () => {
    const vs = ["originalResult", "output"].map((id) =>
      document.getElementById(id),
    );
    await Promise.all(
      vs.map(
        (v) =>
          new Promise((r) => {
            v.onseeked = r;
            v.currentTime = 1;
          }),
      ),
    );
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 180;
    const x = c.getContext("2d");
    const frames = vs.map((v) => {
      x.drawImage(v, 0, 0, 320, 180);
      return x.getImageData(0, 0, 320, 180).data;
    });
    let changed = 0;
    for (let i = 0; i < frames[0].length; i += 4) {
      if (
        Math.abs(frames[0][i] - frames[1][i]) +
          Math.abs(frames[0][i + 1] - frames[1][i + 1]) +
          Math.abs(frames[0][i + 2] - frames[1][i + 2]) >
        60
      )
        changed++;
    }
    return changed / (320 * 180);
  });
  ok("uploaded B changes decoded output pixels (not passthrough)", diff > 0.1);
  await writeFile("artifacts/oversized.mp4", Buffer.alloc(51 * 1024 * 1024));
  await page.locator("#fileA").setInputFiles("artifacts/oversized.mp4");
  await page.locator("#error").waitFor();
  ok(
    "oversized input rejected",
    /50 MB/.test(await page.locator("#error").textContent()),
  );
  ok("no uncaught errors in regression checks", errors.length === 0);
  await writeFile(
    `verification/${base.includes("127.0.0.1") ? "local" : "public"}-regression.json`,
    JSON.stringify(
      {
        base,
        checks,
        errors,
        pixelChangeFraction: diff,
        date: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
} finally {
  await rm("artifacts/oversized.mp4", { force: true });
  await browser.close();
}
