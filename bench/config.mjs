/**
 * Benchmark configuration.
 *
 * Thresholds, not measurements. Kept apart from both the app and the harness so
 * that "what we agreed to hold the model to" is one reviewable file rather than
 * a set of literals buried in the test runner.
 *
 * The three sections mirror the three questions the benchmark asks:
 *   DIMENSION  — is the model the right size?
 *   VISUAL     — does it look the way it did?
 *   COST       — is it affordable to ship?
 */

/** Assertions on the built geometry, in metres. Checked against the spec sheet. */
export const DIMENSION = {
  /** Fail the gate if any published dimension misses its tolerance. */
  required: true,
  /** Fail if the model is smaller than this fraction of the published value. */
  minFillRatio: 0.98,
};

/**
 * Pixel-diff gate.
 *
 * Image comparison is only meaningful against a reference captured on the same
 * rendering backend. A software rasteriser and a discrete GPU produce
 * different images from identical geometry, and a gate that fails on the
 * difference is measuring the wrong thing. So the renderer identity is recorded
 * with the reference and compared; a mismatch downgrades the section to
 * "unverified" rather than failing it, unless `strictRenderer` is set.
 */
export const VISUAL = {
  /** Fraction of pixels allowed to differ by more than `channelTolerance`. */
  maxDiffFraction: 0.006,
  /** Per-channel 0-255 delta at which a pixel counts as different. */
  channelTolerance: 10,
  /** Views whose reference must exist. Missing reference is a failure. */
  required: true,
  /** Treat a renderer mismatch as a failure rather than a skip. */
  strictRenderer: false,
  /**
   * Views that are allowed to be non-deterministic enough to exclude from the
   * pixel gate. Nothing currently: the whole point of `deterministic` mode is
   * that the render is a pure function of the model and the view.
   */
  exclude: [],
};

/**
 * Performance budgets, per quality tier.
 *
 * Draw calls, triangles and texture counts are properties of the model and are
 * comparable between machines. Frame rate is not: it depends on the GPU. So the
 * frame-rate budget is expressed as a floor for a *named* class of renderer,
 * and the harness reports which class it actually got.
 */
export const COST = {
  /** Global ceilings, checked on every tier. */
  maxDrawCalls: 420,
  maxTriangles: 400_000,
  maxTextures: 64,
  maxGeometries: 320,
  /**
   * Wall-clock budgets for the deterministic path, in milliseconds.
   *
   * Model build is pure CPU and comparable between machines, so it has one
   * budget. First frame is dominated by shader compilation and rasterisation,
   * so it has a budget per renderer class — the same number for a software
   * rasteriser and a discrete GPU would be meaningless in both directions.
   */
  maxBuildMs: 2500,
  maxFirstFrameMs: { software: 20_000, integrated: 6000, discrete: 4000 },

  /**
   * Frame-rate floors, per tier and per renderer class.
   *
   * There is deliberately no floor for the `software` class. A software
   * rasteriser's frame rate measures the CPU, not the model: it is two to three
   * orders of magnitude below any GPU and it responds to core count and
   * memory bandwidth as much as to scene complexity. Gating on it would mean
   * either a floor so low it catches nothing, or a floor that fails on a busy
   * build agent for reasons that have nothing to do with the asset. The number
   * is still measured and reported — it is genuinely useful as a smoke test
   * that the renderer is not wedged — it just does not fail the build.
   */
  tiers: {
    draft: { minFps: { software: null, integrated: 30, discrete: 60 } },
    balanced: { minFps: { software: null, integrated: 20, discrete: 45 } },
    reference: { minFps: { software: null, integrated: 10, discrete: 30 } },
  },

  /** Require the frame-rate floor even on a software rasteriser. */
  requireFpsOnSoftware: false,

  /** Frames sampled when measuring frame rate. */
  sampleFrames: 90,
  /** Renderer strings that count as a software rasteriser. */
  softwareHints: ["swiftshader", "llvmpipe", "softwarerasterizer", "basic render", "microsoft basic"],
  integratedHints: ["intel", "uhd", "iris", "apple m", "adreno", "mali", "vega", "radeon graphics"],
};

/** Canonical viewport for reference capture. Fixed, so images are comparable. */
export const CAPTURE = {
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
  /** Frames rendered after each state change before capturing. */
  settleFrames: 3,
};
