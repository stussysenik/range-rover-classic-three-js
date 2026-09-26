/**
 * Live smoke test of the interactive shell.
 *
 * Exercises the controls the benchmark never touches — the running render loop,
 * the paint selector, the cutaway and dimension overlays, the turntable — and
 * asserts on state rather than pixels. Software rendering makes a screenshot of
 * a continuously animating page unreliable, so the check is on what the app
 * reports about itself, with one capture at the cheapest tier for a look.
 */
import { chromium } from "playwright";

const URL = process.argv[2] ?? "http://127.0.0.1:4173/";
const b = await chromium.launch({
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const p = await b.newPage({ viewport: { width: 1400, height: 880 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e.message)));
p.on("console", (m) => {
  if (m.type() === "error") errs.push(m.text());
});

await p.goto(URL, { waitUntil: "load" });
await p.waitForFunction(() => document.body.dataset.ready === "true", null, { timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));

const fps = await p.evaluate(() => document.getElementById("tFps")?.textContent);
console.log(`live loop:        fps=${fps}`);

const steps = [
  ['button[data-view="left"]', "view -> left"],
  ['button[data-view="hero"]', "view -> hero"],
  ['button[data-paint="nunavut_white"]', "paint -> white"],
  ['button[data-paint="brindisi_green"]', "paint -> green"],
  ["#toggleDims", "dimensions on"],
  ["#toggleCutaway", "cutaway on"],
  ["#toggleInterior", "interior off"],
  ["#toggleInterior", "interior on"],
  ['button[data-tier="balanced"]', "tier -> balanced"],
  ['button[data-tier="draft"]', "tier -> draft"],
  ['button[data-hand="rh"]', "handedness -> RH"],
  ['button[data-hand="lh"]', "handedness -> LH"],
  ["#toggleRotate", "turntable on"],
];
for (const [sel, label] of steps) {
  await p.click(sel);
  await new Promise((r) => setTimeout(r, 500));
  process.stdout.write(`  ${label}\n`);
}
await new Promise((r) => setTimeout(r, 1500));
await p.click("#toggleRotate");

const state = await p.evaluate(() => window.__bench.state());
const stats = await p.evaluate(() => window.__bench.stats());
const report = await p.evaluate(() => window.__bench.measure());

await p.click("#toggleDims");
await p.click("#toggleCutaway");
await p.click('button[data-view="left"]');
await new Promise((r) => setTimeout(r, 2500));
await p.screenshot({ path: "shots/interactive.png", timeout: 120000 });

console.log(`state:            view=${state.view} paint=${state.paint} tier=${state.tier} hand=${state.hand}`);
console.log(`cost:             draws=${stats.drawCalls} tris=${stats.triangles} meshes=${stats.meshesInScene}`);
console.log(`dimensions:       ${report.pass ? "PASS" : "FAIL"} (${report.measurements.length} rows)`);
console.log(`runtime errors:   ${errs.length}${errs.length ? ` — ${errs.slice(0, 3).join(" | ")}` : ""}`);
await b.close();
process.exit(errs.length || !report.pass ? 1 : 0);
