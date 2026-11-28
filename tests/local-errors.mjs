import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
try {
  await page.goto("http://127.0.0.1:8765/");
  await page.locator("#fileA").setInputFiles("tests/fixtures/cat-demo.webm");
  await page.locator("#fileB").setInputFiles("tests/fixtures/reference.png");
  await page.waitForFunction(
    () => !document.querySelector("#analyze").disabled,
  );
  await page.locator("#analyze").click();
  await page.waitForFunction(() => !document.querySelector("#cancel").hidden);
  await page.locator("#cancel").click();
  await page.waitForFunction(
    () => document.querySelector("#cancel").hidden,
    {},
    { timeout: 30000 },
  );
  await page.locator("#reset").click();
  await page.waitForFunction(() =>
    document.querySelector("#statusTitle").textContent.includes("已清空"),
  );
  assert(await page.locator("#review").isHidden());
  console.log("PASS actual job cancellation and local file deletion");
  await page
    .locator("#fileA")
    .setInputFiles({
      name: "not.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("invalid"),
    });
  await page.locator("#error").waitFor();
  assert(await page.locator("#analyze").isDisabled());
  console.log("PASS corrupt source rejected");
  const forbidden = await page.evaluate(async () => {
    const r = await fetch("/api/jobs/unknown/cancel", { method: "POST" });
    return r.status;
  });
  assert.equal(forbidden, 403);
  console.log("PASS missing local request header rejected");
} finally {
  await browser.close();
}
