/**
 * Ad-hoc visual check. Boots the built site in headless Chromium and writes a
 * contact sheet of the canonical views, so the model can be inspected by eye.
 *
 * Not part of the gate — `bench/run.mjs` is. This is the tool for looking at the
 * thing while it is being built.
 *
 *   node tools/shots.mjs [viewId ...] [--url=...] [--out=dir] [--w=1600] [--h=1000]
 */

import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const views = args.filter((a) => !a.startsWith("--"));

const URL = flag("url", "http://127.0.0.1:4173/");
const OUT = flag("out", "shots");
const W = Number(flag("w", 1600));
const TIER = flag("tier", "draft");
const SHOT_TIMEOUT = Number(flag("timeout", 180000));
const H = Number(flag("h", 1000));

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--disable-lcd-text",
  ],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

page.setDefaultTimeout(SHOT_TIMEOUT);
await page.goto(`${URL}?bench=1&tier=${TIER}`, { waitUntil: "load" });
await page.waitForFunction(() => window.__bench !== undefined, null, { timeout: 30000 });
await page.waitForFunction(() => document.body.dataset.ready === "true", null, { timeout: 30000 });

const all = views.length
  ? views
  : (await page.evaluate(() => window.__bench.views.map((v) => v.id)));

if (flag("chrome", "off") === "off") {
  await page.evaluate(() => window.__bench.setChromeVisible(false));
}
const report = await page.evaluate(() => window.__bench.measure());
await writeFile(path.join(OUT, "measurements.json"), JSON.stringify(report, null, 2));

for (const id of all) {
  await page.evaluate((v) => window.__bench.setView(v), id);
  await page.evaluate(() => window.__bench.settle(3));
  await page.screenshot({ path: path.join(OUT, `${id}.png`) });
  process.stdout.write(`  ${id}\n`);
}

const caps = await page.evaluate(() => window.__bench.capabilities);
const stats = await page.evaluate(() => window.__bench.stats());
console.log("\nrenderer :", caps.renderer);
console.log("views    :", all.length);
console.log("draws    :", stats.drawCalls, " tris:", stats.triangles, " meshes:", stats.meshesInScene);
console.log("measure  :", report.pass ? "PASS" : "FAIL", `(${report.measurements.length} rows)`);
for (const m of report.measurements) {
  if (!m.pass) console.log(`   FAIL ${m.label}: model ${(m.measured * 1000).toFixed(0)} vs spec ${(m.expected * 1000).toFixed(0)} mm`);
}
if (errors.length) {
  console.log("\nconsole errors:");
  for (const e of errors.slice(0, 12)) console.log("  ", e);
}

await browser.close();
process.exit(errors.length || !report.pass ? 1 : 0);
