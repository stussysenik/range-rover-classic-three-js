/**
 * Range Rover Classic — reference specification dataset.
 *
 * This module is the single source of truth for the benchmark. Every dimension
 * the geometry is built from lives here, and the benchmark asserts the built
 * model's measured bounding box against these numbers. Nothing in `src/model/`
 * is allowed to hard-code a dimension that is not in this file.
 *
 * Canonical figures are the factory first-generation Range Rover (workshop
 * internal code L100), short wheelbase, 1994–1996 "Classic" badging run.
 * All linear values are stored in METRES and all angles in DEGREES; the public
 * imperial/imperial-source values are retained alongside so the dataset is
 * auditable and so the benchmark can report in both unit systems.
 *
 * Sources (retrieved 2026-09-25):
 *   [W]  Wikipedia — "Range Rover Classic" (Engineering mirror, HandWiki)
 *        Length 175 in SWB / 183 in LWB; width 70.1 in; height 70.9 in (1970–80)
 *        / 70.1 in (1980+); wheelbase 100.0 in SWB / 108.0 in LWB.
 *   [A]  Allison's Range Rover register (allisons.org) — Australian-market
 *        vehicle data sheet: LOA 4478 mm, width 1813 mm, height 1792 mm,
 *        wheelbase 2540 mm, track 1486/1486 mm, ground clearance 206 mm,
 *        approach 30°–33°, departure 30°–33°, turning radius 5.95 m,
 *        unladen mass 2011 kg, tyres 205R16 on 16x7.
 *   [E]  East Coast Rover (eastcoastrover.com) — NAS production spec table:
 *        length 175 in, width 71.6 in (71.4 in from 1989), height 70.8 in,
 *        wheelbase 100 in, track 58.5 in, ground clearance 7.5 in (1987) /
 *        8 in (1988 on), approach 30°, departure 30°, breakover 29°.
 *
 * Where sources disagree we keep BOTH as an explicit [min, max] span rather
 * than silently picking one. The benchmark tolerance is derived from that span,
 * so a model that lands anywhere inside the published range passes, and a model
 * that lands outside it fails with the disputed number named in the report.
 */

export type Provenance = "published" | "derived";

export interface SpecSource {
  readonly tag: "W" | "A" | "E";
  readonly label: string;
  readonly url: string;
}

export const SOURCES: Readonly<Record<"W" | "A" | "E", SpecSource>> = {
  W: {
    tag: "W",
    label: "Wikipedia / HandWiki — Range Rover Classic",
    url: "https://en.wikipedia.org/wiki/Range_Rover_Classic",
  },
  A: {
    tag: "A",
    label: "Allison's — Range Rover Classic, Australian-market data sheet",
    url: "https://www.allisons.org/ll/4/LandRover/Range-Rover/",
  },
  E: {
    tag: "E",
    label: "East Coast Rover — NAS Classic production spec table",
    url: "https://eastcoastrover.com/INFORangeRover.html",
  },
};

const IN = 0.0254;

/** A single physical quantity with its cross-source spread and provenance. */
export interface Quantity {
  /** Canonical value used to build geometry, in the unit named by `unit`. */
  readonly value: number;
  /** Lowest credible value across sources (same unit as `value`). */
  readonly min: number;
  /** Highest credible value across sources (same unit as `value`). */
  readonly max: number;
  readonly unit: "m" | "deg" | "kg" | "count";
  readonly provenance: Provenance;
  readonly sources: readonly string[];
  readonly note?: string;
}

function q(
  value: number,
  min: number,
  max: number,
  unit: Quantity["unit"],
  sources: readonly string[],
  provenance: Provenance = "published",
  note?: string,
): Quantity {
  const base: Quantity = { value, min, max, unit, provenance, sources };
  return note === undefined ? base : { ...base, note };
}

/* -------------------------------------------------------------------------- */
/*  Linear dimensions                                                          */
/* -------------------------------------------------------------------------- */

export const LENGTH: Quantity = q(
  4.478,
  4.445,
  4.478,
  "m",
  ["A", "E"],
  "published",
  "W gives 175 in = 4445 mm; E gives 175 in; A gives 4478 mm.",
);

export const WIDTH: Quantity = q(
  1.813,
  1.781,
  1.832,
  "m",
  ["W", "A", "E"],
  "published",
  "Body width excluding mirrors. W 70.1 in = 1781 mm; A 1813 mm; E 71.6 in = 1818 mm (71.4 in = 1814 mm from 1989).",
);

export const HEIGHT: Quantity = q(
  1.792,
  1.781,
  1.801,
  "m",
  ["W", "A", "E"],
  "published",
  "Overall height at kerb, unladen. W 70.9 in = 1801 mm (1970–80) / 70.1 in = 1781 mm (1980+); A 1792 mm; E 70.8 in = 1798 mm.",
);

export const WHEELBASE: Quantity = q(2.54, 2.54, 2.54, "m", ["W", "A", "E"], "published", "100 in SWB. LWB adds 108 in = 2743 mm.");

export const TRACK_FRONT: Quantity = q(1.486, 1.486, 1.486, "m", ["A", "E"], "published", "58.5 in.");

export const TRACK_REAR: Quantity = q(1.486, 1.486, 1.486, "m", ["A", "E"], "published", "58.5 in.");

export const GROUND_CLEARANCE: Quantity = q(
  0.206,
  0.19,
  0.208,
  "m",
  ["A", "E"],
  "published",
  "Static, standard ride height. A 206 mm; E 8 in = 203 mm. Pre-1988 cars ran 7.5 in = 191 mm; air-suspended LWB runs higher.",
);

/* -------------------------------------------------------------------------- */
/*  Angles — the off-road geometry, and the strongest single-shape fingerprint  */
/* -------------------------------------------------------------------------- */

export const APPROACH_ANGLE: Quantity = q(30, 30, 33, "deg", ["A", "E"], "published", "33° applies to the LWB.");

export const DEPARTURE_ANGLE: Quantity = q(30, 30, 33, "deg", ["A", "E"], "published", "33° applies to the LWB.");

export const BREAKOVER_ANGLE: Quantity = q(29, 29, 30, "deg", ["E"], "published", "30° applies to the LWB.");

export const TURNING_RADIUS: Quantity = q(5.95, 5.95, 6.35, "m", ["A"], "published", "Kerb-to-kerb. LWB 6.35 m.");

/* -------------------------------------------------------------------------- */
/*  Mass, wheels, tyres, occupancy                                             */
/* -------------------------------------------------------------------------- */

export const MASS_UNLADEN: Quantity = q(2011, 2011, 2150, "kg", ["A"], "published", "SWB unladen. LWB 2150 kg.");

export const TYRE_SECTION_WIDTH: Quantity = q(0.205, 0.205, 0.205, "m", ["A"], "published", "205R16.");

export const RIM_DIAMETER: Quantity = q(
  0.4064,
  0.4064,
  0.4064,
  "m",
  ["A"],
  "published",
  "16 in rim, 7 in wide, i.e. a 406.4 mm bead diameter. Stored in metres so the whole sheet shares one unit.",
);

/** Rim width, from the 16x7 fitment. */
export const RIM_WIDTH: Quantity = q(
  0.1778,
  0.1778,
  0.1778,
  "m",
  ["A"],
  "published",
  "7 in rim width.",
);

export const SEATS: Quantity = q(5, 5, 5, "count", ["A"], "published", "Five seats, four doors.");

/**
 * Tyre overall rolling diameter. Derived, not published: 205R16 means a 205 mm
 * section width on a 406.4 mm rim, so the casing rolls out to
 * 406.4 + 2 x 205 = 816.4 mm. The classic 205R16 16x7 wheel is the standard
 * fitment across the whole run and is what sets the arch geometry.
 */
export const TYRE_OUTER_DIAMETER: Quantity = {
  value: RIM_DIAMETER.value + 2 * TYRE_SECTION_WIDTH.value,
  min: 0.8,
  max: 0.82,
  unit: "m",
  provenance: "derived",
  sources: ["A"],
  note: "Bead diameter 406.4 mm plus two 205 mm sidewalls = 816.4 mm rolling diameter. No source states the rolling diameter directly.",
};

/* -------------------------------------------------------------------------- */
/*  Derived overhangs                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Front and rear overhangs. No source publishes these directly, so they are
 * derived from the one hard constraint every source does agree on:
 * `frontOverhang + wheelbase + rearOverhang === length`. The split is set from
 * the Classic's known proportions — a short front overhang over a long,
 * tailgate-mounted-spare rear overhang — and the derived value is tagged so the
 * benchmark reports it as an assumption rather than a measurement.
 */
export const FRONT_OVERHANG: Quantity = {
  value: 0.9,
  min: 0.86,
  max: 0.94,
  unit: "m",
  provenance: "derived",
  sources: ["A", "E"],
  note: `Derived: length ${LENGTH.value} m minus wheelbase ${WHEELBASE.value} m = ${(LENGTH.value - WHEELBASE.value).toFixed(3)} m of total overhang, split 0.900 front / ${(LENGTH.value - WHEELBASE.value - 0.9).toFixed(3)} rear. Not published by any source.`,
};

export const REAR_OVERHANG: Quantity = {
  value: LENGTH.value - WHEELBASE.value - FRONT_OVERHANG.value,
  min: 0.978,
  max: 1.058,
  unit: "m",
  provenance: "derived",
  sources: ["A", "E"],
  note: "Derived: see FRONT_OVERHANG. Closes the identity with LENGTH and WHEELBASE.",
};

/* -------------------------------------------------------------------------- */
/*  Derived approach / departure / breakover                                   */
/* -------------------------------------------------------------------------- */

/**
 * Approach and departure angles are the published ones; the geometry solver
 * derives bumper-overhang heights from them. `atan(h / overhang)` gives h.
 */
export const APPROACH_CLEARANCE: Quantity = {
  value: FRONT_OVERHANG.value * Math.tan((APPROACH_ANGLE.value * Math.PI) / 180),
  min: FRONT_OVERHANG.min * Math.tan((APPROACH_ANGLE.min * Math.PI) / 180),
  max: FRONT_OVERHANG.max * Math.tan((APPROACH_ANGLE.max * Math.PI) / 180),
  unit: "m",
  provenance: "derived",
  sources: ["A", "E"],
  note: "Overhang x tan(approach angle) = height the front bumper edge can clear.",
};

export const DEPARTURE_CLEARANCE: Quantity = {
  value: REAR_OVERHANG.value * Math.tan((DEPARTURE_ANGLE.value * Math.PI) / 180),
  min: REAR_OVERHANG.min * Math.tan((DEPARTURE_ANGLE.min * Math.PI) / 180),
  max: REAR_OVERHANG.max * Math.tan((DEPARTURE_ANGLE.max * Math.PI) / 180),
  unit: "m",
  provenance: "derived",
  sources: ["A", "E"],
  note: "Overhang x tan(departure angle) = height the rear bumper edge can clear.",
};

/* -------------------------------------------------------------------------- */
/*  Convenient derived geometry                                                */
/* -------------------------------------------------------------------------- */

/**
 * The world origin sits on the ground at the longitudinal centre of the car, so
 * the axles are NOT symmetric about x = 0 — the Classic carries a shorter front
 * overhang than rear. These two constants close the identity
 * `frontOverhang + wheelbase + rearOverhang === length` about that origin.
 */
export const HALF_LENGTH: number = LENGTH.value / 2;
export const AXLE_FRONT_X: number = HALF_LENGTH - FRONT_OVERHANG.value;
export const AXLE_REAR_X: number = AXLE_FRONT_X - WHEELBASE.value;

export const HALF_TRACK: number = TRACK_FRONT.value / 2;

/** Axle centre height. Tyre radius above ground, at static ride height. */
export const AXLE_HEIGHT: number = TYRE_OUTER_DIAMETER.value / 2;

/** Underbody plane height — the floor of the vehicle, above the ground. */
export const FLOOR_HEIGHT: number = GROUND_CLEARANCE.value;

/**
 * Sanity check on the derived axle placement. If the spec sheet's lengths and
 * overhangs ever stop closing, the geometry would be silently wrong, so this
 * throws rather than producing a car with mismatched proportions.
 */
export function assertSpecClosure(): void {
  const span = AXLE_FRONT_X - AXLE_REAR_X;
  if (Math.abs(span - WHEELBASE.value) > 1e-9) {
    throw new Error(`axle span ${span} != wheelbase ${WHEELBASE.value}`);
  }
  const total = FRONT_OVERHANG.value + WHEELBASE.value + REAR_OVERHANG.value;
  if (Math.abs(total - LENGTH.value) > 1e-9) {
    throw new Error(`overhangs + wheelbase ${total} != length ${LENGTH.value}`);
  }
}


/** Where the glasshouse begins and ends along the length, as a fraction. */
export const CABIN = {
  /** Windscreen base, as a fraction of wheelbase measured from the front axle. */
  windscreenBaseX: 0.18,
  /** Rear screen base (tailgate glass), as a fraction rearward of the rear axle. */
  rearScreenBaseX: -0.2,
  /** Roof leading edge / trailing edge, absolute X. */
  roofFrontX: 0.34,
  roofRearX: -1.72,
  /** Roof height above ground. Falls out of overall height less roof structure. */
  roofHeight: 1.786,
} as const;

/** Everything, in one record, for iteration in reports and tests. */
export const SPECS = {
  length: LENGTH,
  width: WIDTH,
  height: HEIGHT,
  wheelbase: WHEELBASE,
  trackFront: TRACK_FRONT,
  trackRear: TRACK_REAR,
  groundClearance: GROUND_CLEARANCE,
  approachAngle: APPROACH_ANGLE,
  departureAngle: DEPARTURE_ANGLE,
  breakoverAngle: BREAKOVER_ANGLE,
  turningRadius: TURNING_RADIUS,
  massUnladen: MASS_UNLADEN,
  tyreSectionWidth: TYRE_SECTION_WIDTH,
  rimDiameter: RIM_DIAMETER,
  rimWidth: RIM_WIDTH,
  tyreOuterDiameter: TYRE_OUTER_DIAMETER,
  frontOverhang: FRONT_OVERHANG,
  rearOverhang: REAR_OVERHANG,
  seats: SEATS,
} as const satisfies Record<string, Quantity>;

export type SpecKey = keyof typeof SPECS;

/** Keys the benchmark is allowed to assert on, with the tolerance to apply. */
export const DIMENSION_KEYS = [
  "length",
  "width",
  "height",
  "wheelbase",
  "groundClearance",
  "frontOverhang",
  "rearOverhang",
] as const satisfies readonly SpecKey[];

/**
 * Tolerance for a dimension assertion, in metres.
 *
 * Two terms, added:
 *  1. The published cross-source spread `[min, max]`, because the sources
 *     genuinely disagree and any of them being "right" is acceptable.
 *  2. A small absolute build tolerance, so the model is not required to hit a
 *     quoted figure to the micrometre.
 */
export function toleranceFor(key: SpecKey, buildTolerance = 0.004): number {
  const s = SPECS[key];
  return Math.max(s.max - s.min, 0) / 2 + buildTolerance;
}

/** Format a metre value as mm, for reports. */
export const mm = (metres: number): string => `${(metres * 1000).toFixed(0)} mm`;

/** Format a metre value as inches, for reports. */
export const inches = (metres: number): string => `${(metres / IN).toFixed(1)} in`;

export { IN };
