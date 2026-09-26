/**
 * The product viewer.
 *
 * Owns the renderer, the scene, the camera, the controls and the render loop,
 * and exposes a small command surface. It deliberately does not touch the DOM or
 * the URL: the interactive shell in `main.ts` drives it, and so does the
 * headless benchmark, through the same methods. Anything the benchmark measures
 * is therefore measuring the shipping code path rather than a special build.
 *
 * Determinism is a first-class requirement here, not a nicety. Reference-image
 * diffing is worthless if the camera drifts, the pixel ratio follows the host
 * DPI, or the first frame renders before the IBL has finished pre-filtering. The
 * `deterministic` flag pins all three.
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createMaterials, QUALITY_TIERS, type MaterialSet, type PaintFinish, type QualityTier } from "./materials.ts";
import { createStudio, type Studio } from "./studio.ts";
import { buildExterior, type CarParts } from "./model/exterior.ts";
import { buildInterior, type Handedness, type InteriorParts } from "./model/interior.ts";
import { assertBodyProportions } from "./model/body-section.ts";
import { orbitViews, poseFor, subjectFrames, turntablePose, VIEWS, type CameraPose, type SubjectFrame, type ViewSpec } from "./views.ts";
import { DimensionOverlay, measureVehicle, type MeasurementReport } from "./measure.ts";

/**
 * Fraction of main-frame resolution used for the transmissive pass.
 * 0 disables the pass entirely (three then falls back to alpha blending).
 */
const TIER_TRANSMISSION_SCALE: Record<QualityTier, number> = {
  draft: 0,
  balanced: 0.25,
  reference: 0.5,
};

export interface PickResult {
  readonly name: string;
  readonly material: string;
  readonly point: readonly [number, number, number];
  readonly distance: number;
}

export interface PartInfo {
  readonly name: string;
  readonly material: string;
  readonly vertices: number;
  readonly triangles: number;
  readonly visible: boolean;
}

export interface ViewerOptions {
  readonly tier: QualityTier;
  readonly paint: PaintFinish;
  readonly handedness: Handedness;
  readonly deterministic: boolean;
  readonly interior: boolean;
}

export interface FrameStats {
  readonly fps: number;
  /** Milliseconds per frame, sampled over the reporting window. */
  readonly frameMs: number;
  /** Worst frame in the reporting window. */
  readonly frameMsMax: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly programs: number;
  readonly geometries: number;
  readonly textures: number;
  readonly geometriesInScene: number;
  readonly meshesInScene: number;
}

export interface Viewer {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly car: CarParts;
  readonly interior: InteriorParts;
  readonly overlay: DimensionOverlay;
  readonly studio: Studio;
  readonly frames: Record<string, SubjectFrame>;
  setView(id: string): void;
  setTurntable(angleDeg: number): void;
  setPaint(paint: PaintFinish): void;
  setTier(tier: QualityTier): void;
  setInteriorVisible(v: boolean): void;
  setCutaway(v: boolean): void;
  setDimensions(v: boolean): void;
  setHandedness(h: Handedness): void;
  setAutoRotate(on: boolean): void;
  setExposure(v: number): void;
  /**
   * Scale the image-based lighting contribution. Exposed on the bench surface
   * because separating what the IBL does from what the analytic lights do is
   * the first step in diagnosing any "this surface is the wrong colour" report.
   */
  setEnvIntensity(scale: number): void;
  setLightsEnabled(on: boolean): void;
  setShadowsEnabled(on: boolean): void;
  pose(): CameraPose;
  currentView(): ViewSpec;
  frame(): void;
  start(): void;
  stop(): void;
  stats(): FrameStats;
  measure(): MeasurementReport;
  /**
   * Identify what is under a point in normalised canvas coordinates.
   *
   * A fidelity benchmark needs this as much as the screenshots do: when a
   * surface renders in an unexpected colour, the useful question is "which
   * object is that", and answering it by eye at a 1600-pixel render is guesswork.
   */
  pick(x: number, y: number): PickResult | null;
  /** Every mesh in the scene, with its material and vertex count. */
  parts(): readonly PartInfo[];
  setPartVisible(name: string, visible: boolean): boolean;
  resize(): void;
  dispose(): void;
}

export function createViewer(canvas: HTMLCanvasElement, opts: ViewerOptions): Viewer {
  assertBodyProportions();

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    // In deterministic mode the pixel ratio is pinned, so a reference image taken
    // on a retina host matches one taken on a 1x host.
    preserveDrawingBuffer: opts.deterministic,
  });
  renderer.setPixelRatio(opts.deterministic ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = opts.tier === "reference" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  // Every transmissive material costs an extra full-scene pass per frame, and
  // three runs that pass at a fraction of the main resolution. On a software
  // rasteriser it is the single most expensive thing in the frame by an order of
  // magnitude, so the tier sets it explicitly rather than leaving it at 1.
  renderer.transmissionResolutionScale = TIER_TRANSMISSION_SCALE[opts.tier];

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0c0f);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 120);
  camera.position.set(4.4, 1.9, 3.6);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !opts.deterministic;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.62;
  controls.panSpeed = 0.6;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 1.6;
  controls.maxDistance = 22;
  controls.maxPolarAngle = Math.PI * 0.495; // never go under the floor
  controls.target.set(0, 0.85, 0);

  const studio = createStudio(renderer, opts.tier);
  scene.add(studio.group);
  scene.environment = studio.environment;

  const mats: MaterialSet = createMaterials(opts.tier, opts.paint);
  const car = buildExterior(mats);
  scene.add(car.root);

  const interior = buildInterior(mats, opts.handedness);
  interior.root.visible = opts.interior;
  car.root.add(interior.root);

  const overlay = new DimensionOverlay(scene);

  /* ---------------------------------------------------------------------- */
  /*  Framing                                                               */
  /* ---------------------------------------------------------------------- */

  // Frames are computed from the assembled model, then cached: they only change
  // when the model does, and recomputing them per frame is a wasted Box3 walk
  // over every vertex in the scene.
  const wholeBox = new THREE.Box3().setFromObject(car.root);
  // The viewable set includes the generated turntable steps, so the harness can
  // ask for `orbit-07` by name exactly as it asks for `hero`.
  const ALL_VIEWS: readonly ViewSpec[] = [...VIEWS, ...orbitViews()];

  const frames = subjectFrames({
    min: [wholeBox.min.x, wholeBox.min.y, wholeBox.min.z],
    max: [wholeBox.max.x, wholeBox.max.y, wholeBox.max.z],
  });

  // Point the dimension overlay at the model that actually exists. The overlay
  // draws measured values, so if the geometry is wrong the diagram is wrong in
  // the same way, and the discrepancy is visible rather than hidden behind a
  // correct-looking diagram laid out from the spec sheet.
  const report = measureVehicle(car);
  const wb = report.measurements.find((m) => m.id === "wheelbase")?.measured ?? 2.54;
  const tr = report.measurements.find((m) => m.id === "trackFront")?.measured ?? 1.486;
  overlay.syncTo(report.bounds, wb, tr);

  let current: ViewSpec = ALL_VIEWS.find((v) => v.id === "hero")!;
  let turntableAngle: number | null = null;
  let turntableElevation = 10;
  let turntableFov = 30;
  let turntableFit = 1.28;

  const applyPose = (pose: CameraPose): void => {
    camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    controls.target.set(pose.target[0], pose.target[1], pose.target[2]);
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(controls.target);
    controls.update();
  };

  const resize = (): void => {
    const w = canvas.clientWidth || canvas.width || 1;
    const h = canvas.clientHeight || canvas.height || 1;
    renderer.setSize(w, h, !opts.deterministic);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  const frameCurrent = (): void => {
    const aspect = camera.aspect || 1;
    if (turntableAngle !== null) {
      applyPose(turntablePose(frames, turntableAngle, turntableElevation, turntableFov, aspect, turntableFit));
    } else {
      applyPose(poseFor(current, frames, aspect));
    }
    resize();
  };

  /* ---------------------------------------------------------------------- */
  /*  Loop and statistics                                                   */
  /* ---------------------------------------------------------------------- */

  const WINDOW_MS = 500;
  let framesSinceReport = 0;
  let windowStart = performance.now();
  let lastFrame = performance.now();
  let fps = 0;
  let frameMs = 0;
  let frameMsMax = 0;
  let running = false;
  let rafId = 0;

  const sample = (now: number): void => {
    const dt = now - lastFrame;
    lastFrame = now;
    framesSinceReport += 1;
    if (dt > frameMsMax) frameMsMax = dt;
    if (now - windowStart >= WINDOW_MS) {
      fps = (framesSinceReport * 1000) / (now - windowStart);
      frameMs = (now - windowStart) / framesSinceReport;
      framesSinceReport = 0;
      windowStart = now;
      frameMsMax = 0;
    }
  };

  const tick = (now: number): void => {
    if (!running) return;
    controls.update();
    renderer.render(scene, camera);
    sample(now);
    rafId = requestAnimationFrame(tick);
  };

  /* ---------------------------------------------------------------------- */
  /*  Public surface                                                        */
  /* ---------------------------------------------------------------------- */

  const viewer: Viewer = {
    scene,
    camera,
    renderer,
    controls,
    car,
    interior,
    overlay,
    studio,
    frames,

    setView(id) {
      const v = ALL_VIEWS.find((x) => x.id === id);
      if (!v) throw new Error(`unknown view: ${id}`);
      current = v;
      turntableAngle = null;
      frameCurrent();
    },

    setTurntable(angleDeg) {
      turntableAngle = angleDeg;
      frameCurrent();
    },

    setPaint(paint) {
      // Only the base colour and its specular response change; the flake and
      // clearcoat are properties of the finish, not the colour.
      const spec = createMaterials(mats.tier, paint);
      mats.paint.color.set(spec.paint.color);
      mats.paint.metalness = spec.paint.metalness;
      mats.paint.roughness = spec.paint.roughness;
      mats.paint.clearcoatRoughness = spec.paint.clearcoatRoughness;
      mats.paint.name = `paint:${paint}`;
      spec.dispose();
    },

    setTier(tier) {
      if (!QUALITY_TIERS.includes(tier)) throw new Error(`unknown tier: ${tier}`);
      // Swapping tier means swapping the material set, because transmission and
      // the anisotropy settings are baked in at construction. The geometry is
      // unaffected, which is the point: the tier axis must not change the model.
      renderer.shadowMap.type = tier === "reference" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      renderer.transmissionResolutionScale = TIER_TRANSMISSION_SCALE[tier];
      studio.setTier(tier);
      overlay.setTier(tier);
    },

    setInteriorVisible(v) {
      interior.root.visible = v;
    },

    setCutaway(v) {
      // A cutaway hides the near-side glass and roof skin so the cabin is
      // visible, rather than exploding the model apart — which is a different
      // feature and a worse one for judging a car.
      car.glass.visible = !v;
      car.shell.visible = !v;
      const hide = ["body-shell", "roof-details", "mirror-glass", "wiper-arms"];
      for (const n of hide) {
        const o = car.body.getObjectByName(n);
        if (o) o.visible = !v;
      }
      interior.root.visible = true;
    },

    setDimensions(v) {
      overlay.setVisible(v);
    },

    setHandedness(h) {
      interior.setHandedness(h);
    },

    setAutoRotate(on) {
      // Determinism pins damping, which is what would make a turntable
      // non-reproducible frame to frame. Auto-rotation is not part of that: the
      // benchmark uses it purely to keep the camera moving while it measures
      // frame cost, so it is allowed in deterministic mode too.
      controls.autoRotate = on;
      controls.autoRotateSpeed = 1.4;
    },

    setExposure(v) {
      renderer.toneMappingExposure = v;
    },

    setEnvIntensity(scale) {
      const s = scene.environment;
      if (s) {
        mats.baseEnvIntensity = mats.baseEnvIntensity ?? mats.paint.envMapIntensity;
        mats.paint.envMapIntensity = mats.baseEnvIntensity * scale;
        mats.glass.envMapIntensity = mats.glass.envMapIntensity;
        scene.environmentIntensity = scale;
      }
    },

    setShadowsEnabled(on) {
      renderer.shadowMap.enabled = on;
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const mm of m ? (Array.isArray(m) ? m : [m]) : []) mm.needsUpdate = true;
      });
    },

    setLightsEnabled(on) {
      studio.group.traverse((o) => {
        if ((o as THREE.DirectionalLight).isDirectionalLight || (o as THREE.HemisphereLight).isHemisphereLight) {
          o.visible = on;
        }
      });
    },

    pose() {
      return {
        position: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
        fov: camera.fov,
      };
    },

    currentView() {
      return current;
    },

    frame() {
      frameCurrent();
    },

    start() {
      if (running) return;
      running = true;
      lastFrame = performance.now();
      windowStart = lastFrame;
      framesSinceReport = 0;
      rafId = requestAnimationFrame(tick);
    },

    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },

    stats() {
      const info = renderer.info;
      let meshes = 0;
      const seen = new Set<string>();
      scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          meshes += 1;
          const g = (o as THREE.Mesh).geometry;
          if (g) seen.add(g.uuid);
        }
      });
      const geometries = seen.size;
      return {
        fps,
        frameMs,
        frameMsMax,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        programs: info.programs?.length ?? 0,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        geometriesInScene: geometries,
        meshesInScene: meshes,
      };
    },

    measure() {
      return measureVehicle(car);
    },

    pick(x, y) {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(x * 2 - 1, -(y * 2 - 1)), camera);
      const hits = ray.intersectObject(scene, true);
      const hit = hits.find((h) => h.object.visible && h.object instanceof THREE.Mesh);
      if (!hit) return null;
      const obj = hit.object as THREE.Mesh;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      return {
        name: obj.name || obj.type,
        material: mat?.name ?? "unknown",
        point: [hit.point.x, hit.point.y, hit.point.z],
        distance: hit.distance,
      };
    },

    parts() {
      const out: PartInfo[] = [];
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const g = o.geometry;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        const index = g.getIndex();
        out.push({
          name: o.name || o.type,
          material: mat?.name ?? "unknown",
          vertices: g.getAttribute("position")?.count ?? 0,
          triangles: index ? index.count / 3 : (g.getAttribute("position")?.count ?? 0) / 3,
          visible: o.visible,
        });
      });
      return out;
    },

    setPartVisible(name, visible) {
      const o = scene.getObjectByName(name);
      if (!o) return false;
      o.visible = visible;
      return true;
    },

    resize,

    dispose() {
      running = false;
      cancelAnimationFrame(rafId);
      controls.dispose();
      scene.traverse((o) => {
        if ((o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points)) {
          o.geometry.dispose();
        }
      });
      interior.dispose();
      overlay.dispose();
      mats.dispose();
      studio.dispose();
      renderer.dispose();
    },
  };

  resize();
  viewer.setView("hero");
  return viewer;
}

