/**
 * Application shell.
 *
 * Owns the DOM and the URL, wires the controls, and publishes `window.__bench` —
 * the command surface the headless harness drives. Both the interactive page
 * and the benchmark go through the same `Viewer` methods and the same view list
 * in `views.ts`, so a reference image is a picture of the shipping render path,
 * not of a special test build.
 */

import { createViewer, type FrameStats, type Viewer } from "./viewer.ts";
import { QUALITY_TIERS, PAINT_LIST, type PaintFinish, type QualityTier } from "./materials.ts";
import { orbitViews, VIEWS, type ViewSpec } from "./views.ts";
import { formatMeasurement, type MeasurementReport } from "./measure.ts";
import type { Handedness } from "./model/interior.ts";

/* -------------------------------------------------------------------------- */
/*  URL state                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * View state lives in the query string, so any framing in the product view is a
 * link. The benchmark uses the same parameter names to request a specific
 * render, which is why the harness and the shareable URL cannot drift apart.
 */
interface UiState {
  view: string;
  paint: PaintFinish;
  tier: QualityTier;
  interior: boolean;
  cutaway: boolean;
  dims: boolean;
  rotate: boolean;
  hand: Handedness;
  orbit: number | null;
}

const ALL_VIEWS: ViewSpec[] = [...VIEWS, ...orbitViews()];

function readState(): UiState {
  const q = new URLSearchParams(location.search);
  const num = (k: string): number | null => {
    const v = q.get(k);
    return v === null ? null : Number(v);
  };
  const bool = (k: string, d: boolean): boolean => {
    const v = q.get(k);
    return v === null ? d : v === "1" || v === "true";
  };
  const paint = q.get("paint");
  const tier = q.get("tier");
  return {
    view: q.get("view") ?? "hero",
    paint: PAINT_LIST.some((p) => p.id === paint) ? (paint as PaintFinish) : "brindisi_green",
    tier: QUALITY_TIERS.includes(tier as QualityTier) ? (tier as QualityTier) : "balanced",
    interior: bool("interior", true),
    cutaway: bool("cutaway", false),
    dims: bool("dims", false),
    rotate: bool("rotate", false),
    hand: q.get("hand") === "rh" ? "rh" : "lh",
    orbit: num("orbit"),
  };
}

function writeState(s: UiState, replace = true): void {
  const q = new URLSearchParams();
  q.set("view", s.view);
  if (s.paint !== "brindisi_green") q.set("paint", s.paint);
  if (s.tier !== "balanced") q.set("tier", s.tier);
  if (s.interior) q.set("interior", "1");
  if (s.cutaway) q.set("cutaway", "1");
  if (s.dims) q.set("dims", "1");
  if (s.rotate) q.set("rotate", "1");
  if (s.hand === "rh") q.set("hand", "rh");
  if (s.orbit !== null) q.set("orbit", String(s.orbit));
  const url = `${location.pathname}?${q.toString()}`;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

/* -------------------------------------------------------------------------- */
/*  Boot                                                                       */
/* -------------------------------------------------------------------------- */

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>("scene");
const loader = $("loader");
const fatal = $("fatal");

function showFatal(message: string): void {
  fatal.textContent = message;
  fatal.hidden = false;
  loader.hidden = true;
}

if (!hasWebGL2()) {
  showFatal("This benchmark needs WebGL 2. Try a current Chrome, Edge, Firefox or Safari.");
} else {
  try {
    boot();
  } catch (err) {
    showFatal(err instanceof Error ? err.message : String(err));
    throw err;
  }
}

function hasWebGL2(): boolean {
  try {
    return document.createElement("canvas").getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

function boot(): void {
  const t0 = performance.now();
  const params = new URLSearchParams(location.search);
  const deterministic = params.get("bench") === "1";

  let state = readState();
  if (!ALL_VIEWS.some((v) => v.id === state.view)) state = { ...state, view: "hero" };

  const viewer: Viewer = createViewer(canvas, {
    tier: state.tier,
    paint: state.paint,
    handedness: state.hand,
    deterministic,
    interior: state.interior,
  });

  const buildMs = performance.now() - t0;

  /* --- view chips ---------------------------------------------------------- */
  const chips = $("viewChips");
  const groups: Record<ViewSpec["group"], string> = {
    elevation: "Elevations",
    "three-quarter": "Three-quarter",
    detail: "Details",
    interior: "Interior",
    orbit: "Turntable",
  };
  for (const [group, label] of Object.entries(groups) as [ViewSpec["group"], string][]) {
    const row = document.createElement("div");
    row.className = "chips__row";
    const heading = document.createElement("span");
    heading.className = "chips__label";
    heading.textContent = label;
    row.append(heading);
    for (const v of ALL_VIEWS.filter((x) => x.group === group)) {
      const b = document.createElement("button");
      b.className = "chip";
      b.type = "button";
      b.dataset.view = v.id;
      b.textContent = v.label;
      b.setAttribute("aria-pressed", String(v.id === state.view));
      b.addEventListener("click", () => selectView(v.id));
      row.append(b);
    }
    chips.append(row);
  }

  function selectView(id: string): void {
    const v = ALL_VIEWS.find((x) => x.id === id);
    if (!v) return;
    state = { ...state, view: id, orbit: null };
    viewer.setView(id);
    writeState(state);
    syncChips();
  }

  function syncChips(): void {
    for (const b of chips.querySelectorAll<HTMLButtonElement>(".chip")) {
      b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
    }
  }

  /* --- paint swatches ------------------------------------------------------ */
  const swatches = $("paintSwatches");
  for (const p of PAINT_LIST) {
    const b = document.createElement("button");
    b.className = "swatch";
    b.type = "button";
    b.title = p.label;
    b.dataset.paint = p.id;
    b.style.setProperty("--c", `#${p.color.toString(16).padStart(6, "0")}`);
    b.setAttribute("aria-label", p.label);
    b.setAttribute("aria-pressed", String(p.id === state.paint));
    b.addEventListener("click", () => {
      state = { ...state, paint: p.id };
      viewer.setPaint(p.id);
      writeState(state);
      for (const s of swatches.querySelectorAll(".swatch")) {
        s.setAttribute("aria-pressed", String((s as HTMLElement).dataset.paint === p.id));
      }
    });
    swatches.append(b);
  }

  /* --- tier ---------------------------------------------------------------- */
  const tierSeg = $("tierSeg");
  for (const t of QUALITY_TIERS) {
    const b = document.createElement("button");
    b.className = "seg__btn";
    b.type = "button";
    b.dataset.tier = t;
    b.textContent = t;
    b.setAttribute("aria-pressed", String(t === state.tier));
    b.addEventListener("click", () => {
      state = { ...state, tier: t };
      viewer.setTier(t);
      writeState(state);
      for (const s of tierSeg.querySelectorAll(".seg__btn")) {
        s.setAttribute("aria-pressed", String((s as HTMLElement).dataset.tier === t));
      }
    });
    tierSeg.append(b);
  }

  /* --- toggles ------------------------------------------------------------- */
  const toggles: readonly [string, (v: boolean) => void, (v: boolean) => boolean][] = [
    ["toggleInterior", (v) => viewer.setInteriorVisible(v), (v) => state.interior === v],
    ["toggleCutaway", (v) => viewer.setCutaway(v), (v) => state.cutaway === v],
    ["toggleDims", (v) => viewer.setDimensions(v), (v) => state.dims === v],
    ["toggleRotate", (v) => viewer.setAutoRotate(v), (v) => state.rotate === v],
  ];
  for (const [id, apply] of toggles) {
    const el = $<HTMLInputElement>(id);
    el.checked = state[id === "toggleInterior" ? "interior" : id === "toggleCutaway" ? "cutaway" : id === "toggleDims" ? "dims" : "rotate"];
    el.addEventListener("change", () => {
      state = {
        ...state,
        interior: el.id === "toggleInterior" ? el.checked : state.interior,
        cutaway: el.id === "toggleCutaway" ? el.checked : state.cutaway,
        dims: el.id === "toggleDims" ? el.checked : state.dims,
        rotate: el.id === "toggleRotate" ? el.checked : state.rotate,
      };
      apply(el.checked);
      writeState(state);
    });
    void apply;
  }
  viewer.setInteriorVisible(state.interior);
  viewer.setCutaway(state.cutaway);
  viewer.setDimensions(state.dims);
  viewer.setAutoRotate(state.rotate);

  const handSeg = $("handSeg");
  for (const h of ["lh", "rh"] as const) {
    const b = document.createElement("button");
    b.className = "seg__btn";
    b.type = "button";
    b.dataset.hand = h;
    b.textContent = h.toUpperCase();
    b.setAttribute("aria-pressed", String(h === state.hand));
    b.addEventListener("click", () => {
      state = { ...state, hand: h };
      viewer.setHandedness(h);
      writeState(state);
      for (const s of handSeg.querySelectorAll(".seg__btn")) {
        s.setAttribute("aria-pressed", String((s as HTMLElement).dataset.hand === h));
      }
    });
    handSeg.append(b);
  }

  /* --- apply the initial state, then reveal -------------------------------- */
  if (state.orbit !== null) viewer.setTurntable(state.orbit);
  else viewer.setView(state.view);

  const onResize = (): void => viewer.resize();
  window.addEventListener("resize", onResize);

  // Render one frame before hiding the loader, so the reveal never shows an
  // empty canvas and a burst of unstyled layout shift.
  const firstFrameT0 = performance.now();
  viewer.frame();
  viewer.renderer.render(viewer.scene, viewer.camera);
  const firstFrameMs = performance.now() - firstFrameT0;
  loader.hidden = true;

  if (!deterministic) viewer.start();

  /* --- telemetry ----------------------------------------------------------- */
  const elFps = $("tFps");
  const elMs = $("tMs");
  const elCalls = $("tCalls");
  const elTris = $("tTris");
  const elMeshes = $("tMeshes");
  const elTex = $("tTex");

  const panelBody = $("measureBody");
  const panelVerdict = $("measureVerdict");

  const refreshMeasure = (): MeasurementReport => {
    const r = viewer.measure();
    panelBody.replaceChildren();
    for (const m of r.measurements) {
      const row = document.createElement("div");
      row.className = `mrow${m.pass ? "" : " mrow--fail"}`;
      const name = document.createElement("span");
      name.className = "mrow__name";
      name.textContent = m.label;
      const val = document.createElement("span");
      val.className = "mrow__val";
      val.textContent = `${(m.measured * 1000).toFixed(0)}`;
      const spec = document.createElement("span");
      spec.className = "mrow__spec";
      spec.textContent = `${(m.expected * 1000).toFixed(0)}${m.provenance === "derived" ? "*" : ""}`;
      row.append(name, val, spec);
      row.title = `${formatMeasurement(m)} — tolerance ±${(m.tolerance * 1000).toFixed(0)} mm`;
      panelBody.append(row);
    }
    panelVerdict.textContent = r.pass
      ? `all ${r.measurements.length} dimensions within tolerance`
      : `${r.measurements.filter((m) => !m.pass).length} of ${r.measurements.length} outside tolerance`;
    panelVerdict.className = r.pass ? "verdict verdict--ok" : "verdict verdict--bad";
    return r;
  };
  const report = refreshMeasure();

  if (!deterministic) {
    setInterval(() => {
      const s: FrameStats = viewer.stats();
      elFps.textContent = s.fps > 0 ? s.fps.toFixed(0) : "—";
      elMs.textContent = s.fps > 0 ? s.frameMs.toFixed(1) : "—";
      elCalls.textContent = String(s.drawCalls);
      elTris.textContent = `${(s.triangles / 1000).toFixed(0)}k`;
      elMeshes.textContent = String(s.meshesInScene);
      elTex.textContent = String(s.textures);
    }, 500);
  } else {
    const s = viewer.stats();
    elFps.textContent = "—";
    elMs.textContent = "—";
    elCalls.textContent = String(s.drawCalls);
    elTris.textContent = String(s.triangles);
    elMeshes.textContent = String(s.meshesInScene);
    elTex.textContent = String(s.textures);
  }

  /* --- benchmark command surface ------------------------------------------- */
  const gl = viewer.renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const capabilities = {
    webgl2: gl instanceof WebGL2RenderingContext,
    version: gl.getParameter(gl.VERSION) as string,
    vendor: dbg ? (gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) as string) : "unknown",
    renderer: dbg ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) as string) : "unknown",
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    maxSamples: (gl instanceof WebGL2RenderingContext ? gl.getParameter(gl.MAX_SAMPLES) : 0) as number,
    maxAnisotropy: viewer.renderer.capabilities.getMaxAnisotropy(),
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
  };

  let ready = true;
  (window as unknown as { __bench: unknown }).__bench = {
    version: 1,
    deterministic,
    views: ALL_VIEWS.map((v) => ({ id: v.id, label: v.label, group: v.group })),
    /** Every view the app can show, including the generated turntable steps. */
    allViewIds: ALL_VIEWS.map((v) => v.id),
    state: () => ({ ...state }),
    setView: (id: string) => selectView(id),
    setTurntable: (a: number) => {
      viewer.setTurntable(a);
      state = { ...state, orbit: a };
    },
    setPaint: (p: PaintFinish) => {
      viewer.setPaint(p);
      state = { ...state, paint: p };
    },
    setTier: (t: QualityTier) => viewer.setTier(t),
    setInterior: (v: boolean) => viewer.setInteriorVisible(v),
    setCutaway: (v: boolean) => viewer.setCutaway(v),
    setDimensions: (v: boolean) => viewer.setDimensions(v),
    setHandedness: (h: Handedness) => viewer.setHandedness(h),
    setAutoRotate: (v: boolean) => viewer.setAutoRotate(v),
    setExposure: (v: number) => viewer.setExposure(v),
    setEnvIntensity: (v: number) => viewer.setEnvIntensity(v),
    setLightsEnabled: (v: boolean) => viewer.setLightsEnabled(v),
    setShadowsEnabled: (v: boolean) => viewer.setShadowsEnabled(v),
    /**
     * Hide the instrument panel. Reference images for a fidelity benchmark must
     * be pictures of the render; a screenshot with a measurement table laid over
     * it is a picture of the UI, and diffing it measures the wrong thing.
     */
    setChromeVisible: (v: boolean) => {
      document.body.classList.toggle("chrome-hidden", !v);
    },
    resize: (w: number, h: number) => {
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      viewer.resize();
      viewer.frame();
    },
    /** Render `n` frames back to back. Lets the harness wait for a settled frame. */
    settle: (n = 2) => {
      for (let i = 0; i < n; i += 1) viewer.renderer.render(viewer.scene, viewer.camera);
    },
    /**
     * Measure frame rate by driving real frames from a rAF loop.
     *
     * The interactive loop is not running in benchmark mode — determinism and
     * an always-on loop are mutually exclusive — so the harness has to pump the
     * renderer itself. Counting rAF ticks without rendering would measure the
     * compositor's idle rate, which is a flattering number and a meaningless one.
     */
    measureFps: (frames = 90) =>
      new Promise<number>((resolve) => {
        let n = 0;
        const t0 = performance.now();
        const tick = (): void => {
          viewer.renderer.render(viewer.scene, viewer.camera);
          n += 1;
          if (n >= frames) {
            resolve((n * 1000) / (performance.now() - t0));
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),

    measure: (): MeasurementReport => viewer.measure(),
    pick: (x: number, y: number) => viewer.pick(x, y),
    parts: () => viewer.parts(),
    setPartVisible: (n: string, v: boolean) => viewer.setPartVisible(n, v),
    refreshMeasure,
    stats: (): FrameStats => viewer.stats(),
    pose: () => viewer.pose(),
    capabilities,
    timings: { buildMs, firstFrameMs },
    report,
    ready: () => ready,
  };

  window.addEventListener("beforeunload", () => {
    window.removeEventListener("resize", onResize);
    viewer.dispose();
  });

  document.body.dataset.ready = "true";
  ready = true;
}
