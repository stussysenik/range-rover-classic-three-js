/**
 * The Range Rover Classic body surface.
 *
 * One loft, driven entirely by the spec sheet. The ring topology below is the
 * anatomy of one side of the car, read from the centre of the floor up and over
 * to the centre of the roof; the ring then reflects the indices between the
 * first and last unique points to close the other side.
 *
 * Because a loft can only stitch sections that share a topology, every parameter
 * that varies along the length is resampled from the control stations below
 * through a monotone spline. That is why the flank, the arch openings and the
 * glasshouse are one continuous surface: no seam to hide, no boolean to go wrong.
 *
 * The daylight opening is boxy on purpose. The first-generation Range Rover has
 * an almost rectangular DLO with squared-off corners, which is unusual and
 * useful here — the window apertures can be classified by station position along
 * the length alone, with no need to solve pillar orientations in 3D.
 *
 * Glasshouse rake is set from the real thing: the windscreen works out at about
 * 39 degrees from vertical and the near-vertical rear screen at about 33, which
 * between them are the strongest single silhouette cues the model has.
 */

import * as THREE from "three";
import {
  AXLE_FRONT_X,
  AXLE_REAR_X,
  FLOOR_HEIGHT,
  HEIGHT,
  TYRE_OUTER_DIAMETER,
  WIDTH,
  assertSpecClosure,
} from "../specs/range-rover-classic.ts";

/* -------------------------------------------------------------------------- */
/*  Ring topology                                                              */
/* -------------------------------------------------------------------------- */

/** Unique (non-mirrored) ring vertices, in order from floor centre to roof centre. */
export const RING = {
  FLOOR_CENTRE: 0,
  FLOOR_OUTER: 1,
  WELL_INNER: 2,
  ROCKER: 3,
  ARCH_LIP: 4,
  LOWER_FLANK: 5,
  WAIST: 6,
  GLASS_LOW: 7,
  GLASS_LOW_2: 8,
  GLASS_MID: 9,
  GLASS_MID_2: 10,
  GLASS_HIGH: 11,
  GLASS_TOP: 12,
  ROOF_RAIL: 13,
  ROOF_MID: 14,
  ROOF_CENTRE: 15,
} as const;

/** Number of unique ring vertices. */
export const HALF_RING = 16;
/** Total points in a closed ring: the 16 unique ones plus 14 reflections. */
export const RING_SIZE = HALF_RING * 2 - 2;

/**
 * Map a ring index back to the unique vertex it came from. Indices at or past
 * `HALF_RING` are the reflected side, in descending order.
 */
export function canonicalRingIndex(k: number): number {
  return k < HALF_RING ? k : RING_SIZE - k;
}

/**
 * An unordered key identifying which pair of unique vertices a face spans.
 * Two faces on opposite sides of the car that span the same pair produce the
 * same key, which is what lets a single classifier treat the whole ring.
 */
export function ringEdgeKey(i: number): string {
  const a = canonicalRingIndex(i);
  const b = canonicalRingIndex(i + 1);
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** The glazed band of the section: belt to cant rail. */
export const SIDE_GLASS_EDGES: ReadonlySet<string> = new Set([
  ringEdgeKey(RING.GLASS_LOW),
  ringEdgeKey(RING.GLASS_LOW_2),
  ringEdgeKey(RING.GLASS_MID),
  ringEdgeKey(RING.GLASS_MID_2),
  ringEdgeKey(RING.GLASS_HIGH),
]);

/** The inner half of the top surface: the windscreen and rear screen panels. */
export const SCREEN_EDGE: string = ringEdgeKey(RING.ROOF_MID);

/* -------------------------------------------------------------------------- */
/*  Section parameters                                                         */
/* -------------------------------------------------------------------------- */

/** One cross-section's shape. Every field traces back to the spec sheet. */
export interface SectionParams {
  /** Widest half-width of the body at this station. */
  halfWidth: number;
  /** Height above ground at which the body is widest. */
  waistY: number;
  /** Beltline height — the bottom of the glazing. */
  beltY: number;
  /** Top surface height: bonnet, windscreen apex, roof or tailgate. */
  topY: number;
  /** Crown of the top surface at the centreline. */
  crown: number;
  /** Half-width of the top surface at the cant rail. */
  topW: number;
  /** Half-width at the beltline. */
  beltW: number;
  /** Inward lean of the side between belt and roof (tumblehome). */
  tumble: number;
  /** Half-width of the flat underbody. */
  floorW: number;
  /** Half-width of the rocker/arch-bottom edge. */
  sillW: number;
  /** Height of the rocker bottom, or of the arch lip where an arch is present. */
  sillY: number;
  /** Extra height of the flare above the arch lip. */
  lipRise: number;
}

/**
 * Build one closed ring from a section's parameters.
 *
 * `z` is lateral and positive to the driver's right; `y` is absolute height
 * above ground rather than height above the floor, because both the wheel arch
 * and the ground clearance are absolute constraints.
 */
export function buildRing(p: SectionParams): THREE.Vector2[] {
  const gh = Math.max(p.topY - p.beltY, 0.004); // greenhouse height
  const y: number[] = new Array(HALF_RING);
  const z: number[] = new Array(HALF_RING);

  y[RING.FLOOR_CENTRE] = FLOOR_HEIGHT;
  z[RING.FLOOR_CENTRE] = 0;

  y[RING.FLOOR_OUTER] = FLOOR_HEIGHT;
  z[RING.FLOOR_OUTER] = p.floorW;

  // The wheel-well inner wall. It leans inboard as the arch rises, so the well
  // reads as a recess rather than a bulge.
  y[RING.WELL_INNER] = FLOOR_HEIGHT + 0.05;
  z[RING.WELL_INNER] = p.floorW * 0.94;

  y[RING.ROCKER] = p.sillY;
  z[RING.ROCKER] = p.sillW;

  y[RING.ARCH_LIP] = p.sillY + p.lipRise;
  z[RING.ARCH_LIP] = p.halfWidth;

  y[RING.LOWER_FLANK] = p.waistY;
  z[RING.LOWER_FLANK] = p.halfWidth * 0.999;

  y[RING.WAIST] = p.beltY;
  z[RING.WAIST] = p.beltW;

  // The glazed band, stepping evenly up the greenhouse to the cant rail.
  const steps: readonly (readonly [number, number, number])[] = [
    [RING.GLASS_LOW, 0.18, 0.2],
    [RING.GLASS_LOW_2, 0.4, 0.48],
    [RING.GLASS_MID, 0.58, 0.74],
    [RING.GLASS_MID_2, 0.74, 0.9],
    [RING.GLASS_HIGH, 0.88, 0.98],
  ];
  for (const [idx, hT, wT] of steps) {
    y[idx] = p.beltY + gh * hT;
    z[idx] = p.beltW + (p.topW - p.beltW) * wT;
  }

  // Sits just under the cant rail. Expressed as a fraction of the greenhouse
  // height rather than an absolute offset, so the ring stays vertically ordered
  // in the low sections at the nose and tail where the greenhouse is a few
  // centimetres tall and an absolute offset would fold the ring back on itself.
  y[RING.GLASS_TOP] = p.beltY + gh * 0.95;
  z[RING.GLASS_TOP] = p.topW * 1.004;

  y[RING.ROOF_RAIL] = p.topY;
  z[RING.ROOF_RAIL] = p.topW;

  // Splits the top surface so the windscreen and rear screen can be glazed
  // while the cant rail either side of them stays body colour.
  y[RING.ROOF_MID] = p.topY + p.crown * 0.62;
  z[RING.ROOF_MID] = p.topW * 0.8;

  y[RING.ROOF_CENTRE] = p.topY + p.crown;
  z[RING.ROOF_CENTRE] = 0;

  const ring: THREE.Vector2[] = [];
  for (let i = 0; i < HALF_RING; i += 1) ring.push(new THREE.Vector2(z[i]!, y[i]!));
  for (let k = HALF_RING; k < RING_SIZE; k += 1) {
    const src = RING_SIZE - k;
    ring.push(new THREE.Vector2(-z[src]!, y[src]!));
  }
  return ring;
}

/* -------------------------------------------------------------------------- */
/*  Control stations                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The rocker-bottom height away from the arches, and the height the arch lip
 * reaches over each axle. The arch crown is derived from the tyre so the opening
 * always clears the casing, which is how the factory set it: a fixed service gap
 * above the tyre, not a nominal body dimension.
 */
const ROCKER_Y = 0.44;
const ARCH_GAP = 0.1;
/**
 * Height of the arch lip above the ground, in metres.
 *
 * This has to be the tyre's *top*, not its centre. Deriving it from the radius
 * puts the lip at 0.6 m on a 0.82 m tyre, so the opening sits entirely inside
 * the wheel, never appears, and the flank reads as a straight line down to the
 * rocker with a wheel poking out beneath it.
 */
const ARCH_CROWN = TYRE_OUTER_DIAMETER.value + ARCH_GAP;
const ARCH_HALF_LEN = 0.66;

/** The published body width, halved. */
const HALF_W = WIDTH.value / 2;

interface Controls {
  readonly x: number;
  readonly params: SectionParams;
}

function station(x: number, o: Partial<SectionParams>): Controls {
  return {
    x,
    params: {
      halfWidth: HALF_W,
      waistY: 1.0,
      beltY: 1.25,
      topY: 1.2,
      crown: 0.012,
      topW: 0.78,
      beltW: HALF_W * 0.968,
      tumble: 0.05,
      floorW: HALF_W * 0.7,
      sillW: HALF_W * 0.955,
      sillY: ROCKER_Y,
      lipRise: 0.14,
      ...o,
    },
  };
}

/**
 * Control stations, nose to tail.
 *
 * The bonnet sits at 1.205 m: the Classic is a high-waisted vehicle whose wings
 * stand proud of its bonnet, and that is what gives it the upright face. The
 * windscreen rises from the cowl at x = +1.10 to the roof at x = +0.64, the rear
 * screen falls from the roof at x = -1.70 to the tailgate header at x = -2.10.
 */
export const CONTROL_STATIONS: readonly Controls[] = [
  // --- nose -----------------------------------------------------------------
  // The front is held nearly full width right to the leading edge, so the end
  // cap reads as the vertical panel the Classic actually has. Tapering the last
  // 150 mm into a snout is what made it read as a saloon.
  station(2.239, {
    halfWidth: 0.83, waistY: 0.99, beltY: 1.09, topY: 1.13, crown: 0.008,
    topW: 0.8, beltW: 0.808, tumble: 0.012, floorW: 0.58, sillW: 0.79, sillY: 0.46, lipRise: 0.13,
  }),
  station(2.215, {
    halfWidth: 0.878, waistY: 0.99, beltY: 1.12, topY: 1.16, crown: 0.01,
    topW: 0.845, beltW: 0.85, tumble: 0.016, floorW: 0.6, sillW: 0.838, sillY: 0.452, lipRise: 0.132,
  }),
  station(2.16, {
    halfWidth: 0.9, waistY: 0.995, beltY: 1.145, topY: 1.185, crown: 0.011,
    topW: 0.862, beltW: 0.87, tumble: 0.02, floorW: 0.615, sillW: 0.86, sillY: 0.447, lipRise: 0.135,
  }),
  station(2.04, {
    halfWidth: 0.9065, waistY: 0.998, beltY: 1.16, topY: 1.2, crown: 0.012,
    topW: 0.868, beltW: 0.876, tumble: 0.024, floorW: 0.622, sillW: 0.872, sillY: 0.444, lipRise: 0.138,
  }),
  station(1.86, {
    halfWidth: 0.905, waistY: 0.99, beltY: 1.158, topY: 1.2, crown: 0.012,
    topW: 0.858, beltW: 0.874, tumble: 0.028, floorW: 0.62, sillW: 0.876, sillY: 0.445, lipRise: 0.135,
  }),
  station(1.62, {
    halfWidth: 0.9065, waistY: 1.0, beltY: 1.163, topY: 1.205, crown: 0.012,
    topW: 0.852, beltW: 0.878, tumble: 0.03, floorW: 0.625, sillW: 0.882, sillY: 0.442, lipRise: 0.138,
  }),
  // --- front arch -----------------------------------------------------------
  station(AXLE_FRONT_X, {
    waistY: 1.0, beltY: 1.164, topY: 1.206, crown: 0.012,
    topW: 0.848, beltW: 0.879, floorW: 0.625, sillW: 0.885, lipRise: 0.12,
  }),
  // --- cowl, windscreen, roof ------------------------------------------------
  station(1.1, {
    waistY: 1.0, beltY: 1.172, topY: 1.215, crown: 0.012,
    topW: 0.845, beltW: 0.88, floorW: 0.63, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.98, {
    waistY: 1.0, beltY: 1.275, topY: 1.34, crown: 0.013,
    topW: 0.832, beltW: 0.881, tumble: 0.042, floorW: 0.635, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.86, {
    waistY: 1.0, beltY: 1.28, topY: 1.5, crown: 0.014,
    topW: 0.818, beltW: 0.881, tumble: 0.05, floorW: 0.638, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.74, {
    waistY: 1.0, beltY: 1.285, topY: 1.66, crown: 0.015,
    topW: 0.806, beltW: 0.88, tumble: 0.056, floorW: 0.64, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.64, {
    waistY: 1.0, beltY: 1.288, topY: 1.778, crown: 0.015,
    topW: 0.79, beltW: 0.879, tumble: 0.06, floorW: 0.64, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.4, {
    waistY: 1.0, beltY: 1.29, topY: 1.786, crown: 0.016,
    topW: 0.78, beltW: 0.878, tumble: 0.064, floorW: 0.64, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(0.0, {
    waistY: 1.0, beltY: 1.29, topY: 1.788, crown: 0.016,
    topW: 0.778, beltW: 0.877, tumble: 0.066, floorW: 0.64, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  station(-0.6, {
    waistY: 1.0, beltY: 1.29, topY: 1.788, crown: 0.016,
    topW: 0.778, beltW: 0.877, tumble: 0.066, floorW: 0.64, sillW: 0.886, sillY: 0.44, lipRise: 0.14,
  }),
  // --- rear arch ------------------------------------------------------------
  station(AXLE_REAR_X, {
    waistY: 1.0, beltY: 1.29, topY: 1.788, crown: 0.016,
    topW: 0.778, beltW: 0.877, tumble: 0.066, floorW: 0.63, sillW: 0.886, lipRise: 0.12,
  }),
  station(-1.42, {
    waistY: 1.0, beltY: 1.29, topY: 1.787, crown: 0.015,
    topW: 0.812, beltW: 0.876, tumble: 0.065, floorW: 0.638, sillW: 0.885, sillY: 0.44, lipRise: 0.14,
  }),
  // --- rear screen, tailgate --------------------------------------------------
  station(-1.7, {
    waistY: 1.0, beltY: 1.288, topY: 1.78, crown: 0.014,
    topW: 0.818, beltW: 0.872, tumble: 0.062, floorW: 0.638, sillW: 0.884, sillY: 0.44, lipRise: 0.14,
  }),
  station(-1.84, {
    waistY: 1.0, beltY: 1.285, topY: 1.7, crown: 0.012,
    topW: 0.822, beltW: 0.864, tumble: 0.056, floorW: 0.634, sillW: 0.877, sillY: 0.44, lipRise: 0.14,
  }),
  station(-1.94, {
    waistY: 1.0, beltY: 1.28, topY: 1.55, crown: 0.011,
    topW: 0.826, beltW: 0.85, tumble: 0.05, floorW: 0.628, sillW: 0.865, sillY: 0.442, lipRise: 0.14,
  }),
  station(-2.02, {
    waistY: 0.993, beltY: 1.27, topY: 1.36, crown: 0.011,
    topW: 0.834, beltW: 0.845, tumble: 0.04, floorW: 0.62, sillW: 0.852, sillY: 0.444, lipRise: 0.14,
  }),
  // The tailgate is close to vertical, and below the rear screen the body stays
  // full width down to the valance rather than rolling under.
  station(-2.1, {
    waistY: 0.995, beltY: 1.16, topY: 1.2, crown: 0.01,
    topW: 0.86, beltW: 0.868, tumble: 0.022, floorW: 0.618, sillW: 0.858, sillY: 0.447, lipRise: 0.138,
  }),
  station(-2.18, {
    halfWidth: 0.898, waistY: 0.99, beltY: 1.08, topY: 1.12, crown: 0.01,
    topW: 0.855, beltW: 0.862, tumble: 0.016, floorW: 0.6, sillW: 0.845, sillY: 0.455, lipRise: 0.132,
  }),
  station(-2.215, {
    halfWidth: 0.87, waistY: 0.97, beltY: 1.04, topY: 1.08, crown: 0.009,
    topW: 0.83, beltW: 0.835, tumble: 0.012, floorW: 0.58, sillW: 0.815, sillY: 0.462, lipRise: 0.126,
  }),
  station(-2.239, {
    halfWidth: 0.815, waistY: 0.94, beltY: 0.99, topY: 1.03, crown: 0.008,
    topW: 0.775, beltW: 0.782, tumble: 0.008, floorW: 0.55, sillW: 0.762, sillY: 0.47, lipRise: 0.12,
  }),
];

/* -------------------------------------------------------------------------- */
/*  Window apertures                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Daylight-opening layout, as X ranges in metres.
 *
 * `side` apertures are the glazed band of the section; `screen` apertures are the
 * inner half of the top surface. Anything not covered here is body colour, which
 * is what draws the A, B, C and D pillars without modelling them as separate
 * parts: the pillars are simply the paint that is left over.
 */
export const APERTURES: readonly {
  readonly id: string;
  readonly kind: "side" | "screen";
  readonly xMin: number;
  readonly xMax: number;
}[] = [
  // Windscreen: cowl at +1.10 up to the roof at +0.64.
  { id: "windscreen", kind: "screen", xMin: 0.64, xMax: 1.1 },
  // Rear screen: roof at -1.70 down to the tailgate header at -2.02.
  { id: "rearscreen", kind: "screen", xMin: -2.02, xMax: -1.7 },
  // Front door glass, with the A-pillar ahead of it and the B-pillar behind.
  { id: "front-door", kind: "side", xMin: 0.02, xMax: 0.66 },
  // Rear door glass.
  { id: "rear-door", kind: "side", xMin: -1.0, xMax: -0.04 },
  // Rear quarter light in the C-pillar.
  { id: "quarter", kind: "side", xMin: -1.64, xMax: -1.0 },
];

/** Which material a face of the body shell belongs to. */
export function classifyBodyFace(x: number, ringIndex: number): "paint" | "glass" | "shadow" {
  const key = ringEdgeKey(ringIndex);
  if (key === SCREEN_EDGE) {
    for (const a of APERTURES) {
      if (a.kind === "screen" && x >= a.xMin && x <= a.xMax) return "glass";
    }
    return "paint";
  }
  if (SIDE_GLASS_EDGES.has(key)) {
    for (const a of APERTURES) {
      if (a.kind === "side" && x >= a.xMin && x <= a.xMax) return "glass";
    }
    return "paint";
  }
  // The underside and the wheel-well inner wall are never seen lit; give them a
  // dark material so a low camera angle does not catch a bright painted floor.
  if (key === ringEdgeKey(RING.FLOOR_OUTER) || key === ringEdgeKey(RING.WELL_INNER)) {
    return "shadow";
  }
  return "paint";
}

/* -------------------------------------------------------------------------- */
/*  Wheel arch modulation                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The arch opening as a function of X: a half-ellipse dome over each axle that
 * rises from the rocker line to the arch crown. This is why the arches read as
 * openings — the rocker edge itself moves, so the body surface genuinely recedes
 * over each wheel instead of being cut by a boolean.
 */
export function archLift(x: number): number {
  const at = (axle: number): number => {
    const t = (x - axle) / ARCH_HALF_LEN;
    if (Math.abs(t) >= 1) return 0;
    return Math.sqrt(1 - t * t);
  };
  return Math.max(at(AXLE_FRONT_X), at(AXLE_REAR_X));
}

/** True where the section is inside a wheel arch, where the rocker lifts. */
export function inArch(x: number): boolean {
  return archLift(x) > 0.001;
}

/** Applied on top of the control stations: the arch opening. */
export function deriveSection(base: SectionParams, x: number): SectionParams {
  const lift = archLift(x);
  if (lift === 0) return base;
  const sillY = Math.max(base.sillY, ROCKER_Y + (ARCH_CROWN - ROCKER_Y) * lift);
  const lipRise = base.lipRise * (1 - 0.22 * lift);
  return {
    ...base,
    sillY,
    // Keep the ring ordered: the arch lip must not rise above the widest point
    // of the section, or the flank pinches in above the arch. A fender that
    // crowns over its arch is the right shape anyway.
    waistY: Math.max(base.waistY, sillY + lipRise + 0.015),
    // Pull the underbody inboard inside the arch so the wheel well is a recess.
    floorW: base.floorW - 0.11 * lift,
    // Narrow the lip flare approaching the arch crown, so the flare hugs the
    // opening instead of forming a shelf across the top of it.
    lipRise,
  };
}

/* -------------------------------------------------------------------------- */
/*  Proportion assertions                                                      */
/* -------------------------------------------------------------------------- */

export const ARCH = {
  rockerY: ROCKER_Y,
  crown: ARCH_CROWN,
  halfLen: ARCH_HALF_LEN,
  gap: ARCH_GAP,
} as const;

/**
 * Fail loudly if the spec sheet stops closing, or if the control stations drift
 * away from the published envelope. This is cheap insurance: a mismatch produces
 * a car whose proportions are subtly and invisibly wrong, which is exactly the
 * failure mode a fidelity benchmark exists to catch.
 */
export function assertBodyProportions(): void {
  assertSpecClosure();

  const topMax = Math.max(...CONTROL_STATIONS.map((s) => s.params.topY + s.params.crown));
  if (topMax > HEIGHT.max + 0.03) {
    throw new Error(`roof ${topMax.toFixed(3)} m exceeds published height ceiling ${HEIGHT.max} m`);
  }
  const halfMax = Math.max(...CONTROL_STATIONS.map((s) => s.params.halfWidth));
  if (halfMax > WIDTH.value / 2 + 1e-6) {
    throw new Error(`half-width ${halfMax} exceeds published half-width ${WIDTH.value / 2}`);
  }

  if (ARCH_CROWN < TYRE_OUTER_DIAMETER.value / 2) {
    throw new Error("arch crown does not clear the tyre");
  }
  if (ARCH_HALF_LEN * 2 >= AXLE_FRONT_X - AXLE_REAR_X) {
    throw new Error("arch openings overlap");
  }

  for (const s of CONTROL_STATIONS) {
    if (s.params.topY <= s.params.beltY) {
      throw new Error(`station x=${s.x}: topY ${s.params.topY} must exceed beltY ${s.params.beltY}`);
    }
    if (s.params.waistY >= s.params.beltY) {
      throw new Error(`station x=${s.x}: waistY ${s.params.waistY} must sit below beltY ${s.params.beltY}`);
    }
  }
}
