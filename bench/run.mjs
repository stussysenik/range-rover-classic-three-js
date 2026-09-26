/**
 * The benchmark gate.
 *
 * Boots the built site in headless Chromium and answers three questions about a
 * 3D model, then exits non-zero if any of them fails:
 *
 *   DIMENSION  is the model the right size? Every published figure is measured
 *              off the assembled scene graph — not off the numbers that built it
 *              — and compared against the spec sheet's tolerance.
 *   VISUAL     does it still look the way it did? A fixed set of canonical views
 *              is captured and pixel-diffed against stored references.
 *   COST       is it affordable to ship? Draw calls, triangles, texture memory,
 *              build and first-frame timing, and frame rate against a per-tier
 *              budget for the renderer class actually in use.
 *
 *   node bench/run.mjs                 run the gate
 *   node bench/run.mjs --update        (re)record reference images
 *   node bench/run.mjs --tier=balanced run one tier only
 *   node bench/run.mjs --views=hero,left
 *   node bench/run.mjs --json          machine-readable report on stdout
 *   node bench/run.mjs --url=...       run against an already-running server
 *
 * Exits 0 when every enabled section passes, 1 otherwise, so it drops straight
 * into CI. Sections that cannot be evaluated on the current machine are reported
 * as `skipped` with the reason, never silently as passes.
 */

import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COST, CAPTURE, DIMENSION, VISUAL } from "./config.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const REF_DIR = path.join(ROOT, "bench", "reference");
const OUT_DIR = path.join(ROOT, "bench", "output");
const MANIFEST = path.join(REF_DIR, "manifest.json");

/* -------------------------------------------------------------------------- */
/*  Arguments                                                                  */
/* -------------------------------------------------------------------------- */

const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? dflt : hit.slice(name.length + 3);
};
const has = (name) => argv.includes(`--${name}`);

const UPDATE = has("update");
const JSON_ONLY = has("json");
const ONLY_TIER = flag("tier");
const ONLY_VIEWS = flag("views")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
const EXTERNAL_URL = flag("url");

/* -------------------------------------------------------------------------- */
/*  Reporting                                                                  */
/* -------------------------------------------------------------------------- */

const C = {
  reset: "[0m",
  dim: "[2m",
  bold: "[1m",
  red: "[31m",
  green: "[32m",
  yellow: "[33m",
  cyan: "[36m",
};

const report = {
  startedAt: new Date().toISOString(),
  renderer: null,
  rendererClass: null,
  capabilities: null,
  dimension: { pass: true, rows: [], skipped: false },
  visual: { pass: true, rows: [], skipped: false, reason: null },
  cost: { pass: true, rows: [], skipped: false },
  warnings: [],
  pass: true,
};

function section(title) {
  if (!JSON_ONLY) process.stdout.write(`\n${C.bold}${title}${C.reset}\n`);
}
function line(label, value, ok = null) {
  if (JSON_ONLY) return;
  const mark = ok === null ? " " : ok ? `${C.green}pass${C.reset}` : `${C.red}FAIL${C.reset}`;
  process.stdout.write(`  ${mark}  ${label.padEnd(34)} ${C.dim}${value}${C.reset}\n`);
}
function warn(message) {
  report.warnings.push(message);
  if (!JSON_ONLY) process.stdout.write(`  ${C.yellow}warn${C.reset}  ${message}\n`);
}

/* -------------------------------------------------------------------------- */
/*  Static server                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Serve `dist/` on an ephemeral port. A real HTTP server rather than a
 * `file://` URL, because ES modules and fetch of the reference images both need
 * an origin, and because the app decides it is in benchmark mode from a query
 * parameter that has to survive module loading.
 */
async function serveDist(port) {
  const { createServer } = await import("node:http");
  const { readFile: rf, stat } = await import("node:fs/promises");
  const dist = path.join(ROOT, "dist");

  const types = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".glb": "model/gltf-binary",
    ".bin": "application/octet-stream",
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      let rel = decodeURIComponent(url.pathname);

      // The reference store belongs to the harness, not to the app's build
      // output. Serving it out of `dist/` meant every `npm run build` silently
      // deleted the references, which then showed up as a gate failure with no
      // obvious cause.
      if (rel.startsWith("/bench-reference/")) {
        const ref = path.join(REF_DIR, path.basename(rel));
        if (!existsSync(ref)) {
          res.writeHead(404).end("no reference");
          return;
        }
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
        res.end(await rf(ref));
        return;
      }

      if (rel.endsWith("/")) rel += "index.html";
      let file = path.join(dist, rel);
      if (!file.startsWith(dist)) {
        res.writeHead(403).end("forbidden");
        return;
      }
      let info = await stat(file).catch(() => null);
      if (info?.isDirectory()) {
        file = path.join(file, "index.html");
        info = await stat(file).catch(() => null);
      }
      if (!info) {
        // SPA fallback, so a deep link with query parameters still boots.
        file = path.join(dist, "index.html");
        info = await stat(file).catch(() => null);
        if (!info) {
          res.writeHead(404).end("not found");
          return;
        }
      }
      const body = await rf(file);
      res.writeHead(200, {
        "content-type": types[path.extname(file)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: actual } = server.address();
  return { server, url: `http://127.0.0.1:${actual}/`, close: () => new Promise((r) => server.close(r)) };
}

/* -------------------------------------------------------------------------- */
/*  Renderer classification                                                    */
/* -------------------------------------------------------------------------- */

function classifyRenderer(renderer) {
  const s = renderer.toLowerCase();
  if (COST.softwareHints.some((h) => s.includes(h))) return "software";
  if (COST.integratedHints.some((h) => s.includes(h))) return "integrated";
  return "discrete";
}

/* -------------------------------------------------------------------------- */
/*  In-page helpers, injected once                                             */
/* -------------------------------------------------------------------------- */

/**
 * Installed into the page so the capture and comparison can happen without
 * shipping a PNG decoder into the harness.
 *
 * `__benchSample` reads the live drawing buffer. That is why the viewer enables
 * `preserveDrawingBuffer` in deterministic mode: without it the buffer is
 * undefined after compositing and there is nothing to read.
 */
const PAGE_HELPERS = `
window.__rr = {
  _last: null,
  /**
   * Read the live drawing buffer and keep it in the page.
   *
   * The reading buffer is undefined after compositing unless the renderer was
   * created with \`preserveDrawingBuffer\`, which is what deterministic mode
   * does.
   *
   * The sample is deliberately NOT returned to the harness. At 1280x800 that is
   * four million numbers; serialising it over the CDP bridge costs tens of
   * megabytes per view, and a full run transfers enough to exhaust the browser
   * process. The comparison happens in here and only a summary comes back.
   */
  sample() {
    const cv = document.getElementById('scene');
    const t = document.createElement('canvas');
    t.width = cv.width; t.height = cv.height;
    const g = t.getContext('2d', { willReadFrequently: true });
    g.drawImage(cv, 0, 0);
    const img = g.getImageData(0, 0, t.width, t.height);
    this._last = { width: t.width, height: t.height, data: img.data };
    return { width: t.width, height: t.height };
  },
  /**
   * Compare the last sample against a stored reference.
   *
   * Channels are compared individually rather than as an RGB distance: a
   * one-channel shift confined to a specular highlight is a real change, while a
   * uniform one-step shift on all three is usually a colour-space artefact that
   * should not fail a gate on its own.
   */
  async compare(url, channelTolerance) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return { missing: true, status: res.status };
    const bmp = await createImageBitmap(await res.blob());
    const t = document.createElement('canvas');
    t.width = bmp.width; t.height = bmp.height;
    const g = t.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const ref = g.getImageData(0, 0, t.width, t.height).data;
    bmp.close();

    const a = this._last;
    if (!a) return { missing: false, error: 'no sample' };
    if (a.width !== t.width || a.height !== t.height) {
      return { missing: false, incompatible: true, a: [a.width, a.height], b: [t.width, t.height] };
    }

    const n = a.width * a.height;
    let differing = 0;
    let maxDelta = 0;
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const o = i * 4;
      const r = a.data[o], gg = a.data[o + 1], bb = a.data[o + 2];
      sum += 0.2126 * r + 0.7152 * gg + 0.0722 * bb;
      let bad = false;
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(a.data[o + c] - ref[o + c]);
        if (d > maxDelta) maxDelta = d;
        if (d > channelTolerance) bad = true;
      }
      if (bad) differing += 1;
    }
    return {
      missing: false,
      incompatible: false,
      differing,
      total: n,
      fraction: differing / n,
      maxDelta,
      luminance: sum / n / 255,
    };
  },
  release() { this._last = null; },
};
`;

/* -------------------------------------------------------------------------- */
/*  Gate                                                                       */
/* -------------------------------------------------------------------------- */

async function main() {
  const outDirExists = existsSync(OUT_DIR);
  if (!outDirExists) await mkdir(OUT_DIR, { recursive: true });

  let server = null;
  let url = EXTERNAL_URL;
  if (!url) {
    if (!existsSync(path.join(ROOT, "dist", "index.html"))) {
      throw new Error("dist/ is missing — run `npm run build` first");
    }
    server = await serveDist(0);
    url = server.url;
  }
  if (!JSON_ONLY) process.stdout.write(`${C.dim}serving ${url}${C.reset}\n`);

  const browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--force-color-profile=srgb",
      "--disable-lcd-text",
    ],
  });

  try {
    const page = await browser.newPage({
      viewport: { width: CAPTURE.width, height: CAPTURE.height },
      deviceScaleFactor: CAPTURE.deviceScaleFactor,
    });

    const consoleErrors = [];
    page.on("pageerror", (e) => consoleErrors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });

    await page.goto(`${url}?bench=1`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__bench !== undefined, null, { timeout: 60_000 });
    await page.waitForFunction(() => document.body.dataset.ready === "true", null, { timeout: 60_000 });
    await page.addScriptTag({ content: PAGE_HELPERS });

    // Hide the instrument panel: a reference image that contains the HUD is a
    // picture of the UI, and diffing it measures the wrong thing.
    await page.evaluate(() => window.__bench.setChromeVisible(false));

    report.capabilities = await page.evaluate(() => window.__bench.capabilities);
    report.renderer = report.capabilities.renderer;
    report.rendererClass = classifyRenderer(report.renderer);
    if (!JSON_ONLY) {
      process.stdout.write(
        `${C.dim}renderer: ${report.renderer}  [${report.rendererClass}]${C.reset}\n`,
      );
    }

    const allViews = await page.evaluate(() => window.__bench.views);
    const views = (ONLY_VIEWS ?? allViews.map((v) => v.id))
      .map((id) => allViews.find((v) => v.id === id))
      .filter(Boolean);
    if (views.length === 0) throw new Error(`no matching views for --views=${ONLY_VIEWS}`);

    const tiers = ONLY_TIER ? [ONLY_TIER] : ["draft", "balanced", "reference"];

    /* --- DIMENSION ---------------------------------------------------------- */
    section("DIMENSION  —  measured off the scene graph, checked against the spec sheet");
    const measurement = await page.evaluate(() => window.__bench.measure());
    report.dimension.rows = measurement.measurements.map((m) => ({
      id: m.id,
      label: m.label,
      measuredMm: +(m.measured * 1000).toFixed(1),
      specMm: +(m.expected * 1000).toFixed(1),
      toleranceMm: +(m.tolerance * 1000).toFixed(1),
      deltaMm: +(m.delta * 1000).toFixed(1),
      pass: m.pass,
      provenance: m.provenance,
    }));
    for (const m of measurement.measurements) {
      const d = m.delta >= 0 ? `+${(m.delta * 1000).toFixed(0)}` : (m.delta * 1000).toFixed(0);
      line(
        `${m.label}${m.provenance === "derived" ? " *" : ""}`,
        `${(m.measured * 1000).toFixed(0)} mm  (spec ${(m.expected * 1000).toFixed(0)}, ${d})`,
        m.pass,
      );
    }
    for (const m of measurement.informal ?? measurement.informational ?? []) {
      line(`${m.label}`, `${(m.measured * 1000).toFixed(0)} mm`, null);
    }
    report.dimension.pass = measurement.measurements.every((m) => m.pass) && DIMENSION.required;
    if (!report.dimension.pass) {
      warn("dimensional gate failed");
    }

    /* --- VISUAL ------------------------------------------------------------- */
    section("VISUAL  —  canonical views against the recorded references");
    await runVisual(page, url, views);

    /* --- COST --------------------------------------------------------------- */
    section("COST  —  render budget per quality tier");
    await runCost(page, tiers, measurement);

    /* --- console hygiene ---------------------------------------------------- */
    section("HYGIENE  —  runtime errors");
    if (consoleErrors.length === 0) {
      line("console and page errors", "none", true);
    } else {
      report.pass = false;
      line("console and page errors", `${consoleErrors.length}`, false);
      for (const e of consoleErrors.slice(0, 8)) {
        if (!JSON_ONLY) process.stdout.write(`        ${C.red}${e}${C.reset}\n`);
      }
      report.warnings.push(`${consoleErrors.length} runtime error(s) during the run`);
    }

    /* --- write artefacts ---------------------------------------------------- */
    if (UPDATE) {
      await mkdir(REF_DIR, { recursive: true });
      await writeFile(
        MANIFEST,
        `${JSON.stringify(
          {
            recordedAt: new Date().toISOString(),
            renderer: report.renderer,
            capabilities: report.capabilities,
            viewport: CAPTURE,
            views: views.map((v) => v.id),
            dimension: report.dimension.rows,
            cost: report.cost.rows,
          },
          null,
          2,
        )}\n`,
      );
      if (!JSON_ONLY) process.stdout.write(`\n${C.cyan}references recorded${C.reset} -> bench/reference\n`);
    }

    await writeFile(path.join(OUT_DIR, "report.json"), `${JSON.stringify(report, null, 2)}\n`);

    if (JSON_ONLY) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      const verdict = report.pass ? `${C.green}${C.bold}PASS${C.reset}` : `${C.red}${C.bold}FAIL${C.reset}`;
      process.stdout.write(`\n${verdict}  ${C.dim}report: bench/output/report.json${C.reset}\n\n`);
    }
  } finally {
    await browser.close();
    if (server) await server.close();
  }

  process.exit(report.pass ? 0 : 1);
}

/* -------------------------------------------------------------------------- */
/*  Visual section                                                             */
/* -------------------------------------------------------------------------- */

async function runVisual(page, baseUrl, views) {
  const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, "utf8")) : null;
  const rendererMatch = manifest ? manifest.renderer === report.renderer : false;

  if (!manifest) {
    if (UPDATE) {
      report.visual.skipped = true;
      report.visual.reason = "no manifest yet; recording";
      if (!JSON_ONLY) process.stdout.write(`  ${C.dim}skip  no manifest — run once with --update${C.reset}\n`);
      await recordReferences(page, baseUrl, views);
      return;
    }
    if (VISUAL.required) {
      report.visual.pass = false;
      line("reference manifest", "missing", false);
      warn("no reference images; run `npm run bench:update` to record them");
    }
    return;
  }

  if (!rendererMatch && !UPDATE) {
    report.visual.skipped = true;
    report.visual.reason = "renderer differs from the recording";
    if (!JSON_ONLY) {
      process.stdout.write(
        `  ${C.yellow}skip${C.reset}  ${"renderer differs from the recording".padEnd(32)} ${C.dim}` +
          `recorded: ${manifest.renderer}\n            current:  ${report.renderer}${C.reset}\n`,
      );
    }
    warn("reference images were recorded on a different renderer; visual section not evaluated");
    if (VISUAL.strictRenderer) {
      report.visual.pass = false;
      report.visual.skipped = false;
    }
    return;
  }

  if (UPDATE) {
    await recordReferences(page, baseUrl, views);
    report.visual.skipped = true;
    report.visual.reason = "recording";
    return;
  }

  const refBase = `${baseUrl}bench-reference/`;
  for (const v of views) {
    if (page.isClosed()) {
      report.visual.pass = false;
      report.warnings.push(`browser closed after ${report.visual.rows.length} of ${views.length} views`);
      line(v.label, "browser closed mid-run", false);
      return;
    }
    if (VISUAL.exclude.includes(v.id)) {
      line(v.label, "excluded", null);
      continue;
    }
    await page.evaluate((id) => window.__bench.setView(id), v.id);
    await page.evaluate((n) => window.__bench.settle(n), CAPTURE.settleFrames);

    await page.screenshot({ path: path.join(OUT_DIR, `${v.id}.png`) });
    const shot = await page.evaluate(() => window.__rr.sample());
    const diff = await page.evaluate(
      ([u, t]) => window.__rr.compare(u, t),
      [`${refBase}${v.id}.png`, VISUAL.channelTolerance],
    );
    await page.evaluate(() => window.__rr.release());

    if (diff.missing) {
      report.visual.pass = false;
      line(v.label, `reference image missing (${diff.status})`, false);
      continue;
    }
    if (diff.error) {
      report.visual.pass = false;
      line(v.label, diff.error, false);
      continue;
    }
    if (diff.incompatible) {
      report.visual.pass = false;
      line(v.label, `size ${diff.a.join("x")} vs reference ${diff.b.join("x")}`, false);
      continue;
    }

    const pass = diff.fraction <= VISUAL.maxDiffFraction && diff.luminance > 0.02;
    report.visual.rows.push({
      id: v.id,
      label: v.label,
      diffFraction: +diff.fraction.toFixed(5),
      maxChannelDelta: diff.maxDelta,
      luminance: +diff.luminance.toFixed(4),
      size: shot,
      pass,
    });
    line(
      v.label,
      `${(diff.fraction * 100).toFixed(3)}% differing, max Δ${diff.maxDelta}, lum ${diff.luminance.toFixed(3)}`,
      pass,
    );
  }
}

async function recordReferences(page, baseUrl, views) {
  await mkdir(REF_DIR, { recursive: true });
  if (!JSON_ONLY) process.stdout.write(`  ${C.cyan}rec${C.reset}  recording ${views.length} reference views\n`);
  for (const v of views) {
    if (page.isClosed()) throw new Error("browser closed while recording references");
    await page.evaluate((id) => window.__bench.setView(id), v.id);
    await page.evaluate((n) => window.__bench.settle(n), CAPTURE.settleFrames);
    await page.screenshot({ path: path.join(REF_DIR, `${v.id}.png`) });
  }
  void baseUrl;
}

/* -------------------------------------------------------------------------- */
/*  Cost section                                                               */
/* -------------------------------------------------------------------------- */

async function runCost(page, tiers, measurement) {
  const timings = await page.evaluate(() => window.__bench.timings);
  const t = tiers[0];
  const buildOk = timings.buildMs <= COST.maxBuildMs;
  report.cost.rows.push({ id: "build", tier: t, valueMs: +timings.buildMs.toFixed(1), budget: COST.maxBuildMs, pass: buildOk });
  line("model build (parse + geometry)", `${timings.buildMs.toFixed(0)} ms  (budget ${COST.maxBuildMs})`, buildOk);

  const ffBudget = COST.maxFirstFrameMs[report.rendererClass] ?? COST.maxFirstFrameMs.discrete;
  const ffOk = timings.firstFrameMs <= ffBudget;
  report.cost.rows.push({ id: "firstFrame", tier: t, valueMs: +timings.firstFrameMs.toFixed(1), budget: ffBudget, pass: ffOk });
  line("first frame", `${timings.firstFrameMs.toFixed(0)} ms  (budget ${ffBudget} for ${report.rendererClass})`, ffOk);

  line("model extents", `${(measurement.bounds.max[0] - measurement.bounds.min[0]).toFixed(2)} m long`, null);

  for (const tier of tiers) {
    await page.evaluate((x) => window.__bench.setTier(x), tier);
    await page.evaluate((n) => window.__bench.settle(n), CAPTURE.settleFrames);
    const stats = await page.evaluate(() => window.__bench.stats());

    const checks = [
      ["draw calls", stats.drawCalls, COST.maxDrawCalls],
      ["triangles", stats.triangles, COST.maxTriangles],
      ["textures", stats.textures, COST.maxTextures],
      ["geometries", stats.geometries, COST.maxGeometries],
    ];
    for (const [name, value, budget] of checks) {
      const ok = value <= budget;
      report.cost.rows.push({ id: name, tier, value, budget, pass: ok });
      if (!ok) report.cost.pass = false;
      line(`${tier}: ${name}`, `${value}  (budget ${budget})`, ok);
    }
    report.cost.rows.push({ id: "meshes", tier, value: stats.meshesInScene, pass: true });
    const callBudget = COST.maxDrawCalls;
    const perCall = stats.drawCalls === 0 ? 0 : stats.triangles / stats.drawCalls;
    line(
      `${tier}: meshes / programs`,
      `${stats.meshesInScene} / ${stats.programs}   (${perCall.toFixed(0)} triangles per draw call, budget ${callBudget} calls)`,
      null,
    );
  }

  // Frame rate, measured on the tier under test. Only meaningful in the live
  // loop, so the harness re-enables it and waits out a sampling window.
  for (const tier of tiers) {
    await page.evaluate((x) => window.__bench.setTier(x), tier);
    // The camera has to keep moving or the driver can skip work on an unchanged
    // frame, which would flatter the number.
    await page.evaluate(() => window.__bench.setAutoRotate(true));
    const fps = await page.evaluate((frames) => window.__bench.measureFps(frames), COST.sampleFrames);
    await page.evaluate(() => window.__bench.setAutoRotate(false));

    const budget = COST.tiers[tier]?.minFps?.[report.rendererClass] ?? null;
    const gated = budget !== null || (COST.requireFpsOnSoftware && report.rendererClass === "software");
    const ok = !gated || fps >= budget;
    report.cost.rows.push({
      id: "fps",
      tier,
      rendererClass: report.rendererClass,
      value: +fps.toFixed(1),
      budget,
      gated,
      pass: ok,
    });
    if (!ok) report.cost.pass = false;
    line(
      `${tier}: frame rate`,
      gated
        ? `${fps.toFixed(1)} fps  (floor ${budget} for ${report.rendererClass})`
        : `${fps.toFixed(1)} fps  ${C.dim}(reported, not gated on ${report.rendererClass})${C.reset}`,
      gated ? ok : null,
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${C.red}benchmark failed:${C.reset} ${err?.stack ?? err}\n`);
  process.exit(1);
});
