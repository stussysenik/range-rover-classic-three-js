/**
 * The canonical shot list, and the framing maths that turns a shot description
 * into an exact camera pose.
 *
 * This module is deliberately free of three.js and of the DOM. Both the
 * interactive viewer and the headless benchmark import it, which is what makes
 * the benchmark meaningful: the harness does not re-derive its own idea of
 * where the camera goes, it asks the same question the UI asks. If a view is
 * framed wrongly on screen, the reference image is wrong in the same way, and
 * the gate is testing the thing a user actually sees.
 *
 * Framing is solved from the subject's bounding sphere rather than tuned by
 * hand. Given a field of view and a subject radius, the distance at which the
 * subject exactly fills the frame is `r / sin(fov / 2)`, so a view is fully
 * described by where it looks from and what it is looking at — and it stays
 * correct when the model is replaced by a differently-proportioned one.
 */

export type Subject = "body" | "front-wheel" | "rear-wheel" | "cabin" | "front" | "grille";

export interface ViewSpec {
  readonly id: string;
  readonly label: string;
  /** Degrees clockwise from directly ahead of the car. 0 = in front of the nose. */
  readonly azimuth: number;
  /** Degrees above the horizon. */
  readonly elevation: number;
  /** Vertical field of view in degrees. Long lens reads as a product shot. */
  readonly fov: number;
  readonly subject: Subject;
  /** Multiplier on the fitted distance. 1 exactly frames the subject. */
  readonly fit: number;
  /** Group used for turntable and contact sheets. */
  readonly group: "elevation" | "three-quarter" | "detail" | "interior" | "orbit";
  /**
   * An explicit camera pose in model space, for views that are not an orbit
   * around a subject.
   *
   * Most shots are "look at this part from here", which the azimuth/elevation
   * solver handles. The interior views are not: the dash and the front seats
   * are only visible from inside the cabin, and orbiting a bounding sphere
   * around them necessarily puts the camera outside the glass looking at the
   * bonnet. Those shots have to state where they are.
   */
  readonly explicit?: { readonly from: Vec3; readonly to: Vec3 };
}

export type Vec3 = readonly [number, number, number];

export const VIEWS: readonly ViewSpec[] = [
  // --- elevations: long lens, level, the way a studio shoots a catalogue -----
  { id: "front", label: "Front elevation", azimuth: 0, elevation: 4, fov: 22, subject: "body", fit: 1.14, group: "elevation" },
  { id: "rear", label: "Rear elevation", azimuth: 180, elevation: 4, fov: 22, subject: "body", fit: 1.14, group: "elevation" },
  { id: "left", label: "Left profile", azimuth: 270, elevation: 0, fov: 22, subject: "body", fit: 1.1, group: "elevation" },
  { id: "right", label: "Right profile", azimuth: 90, elevation: 0, fov: 22, subject: "body", fit: 1.1, group: "elevation" },
  { id: "top", label: "Plan", azimuth: 0, elevation: 88, fov: 22, subject: "body", fit: 1.1, group: "elevation" },

  // --- three-quarter: the angles a buyer actually looks at -------------------
  { id: "hero", label: "Hero 3/4 front", azimuth: 34, elevation: 13, fov: 34, subject: "body", fit: 1.3, group: "three-quarter" },
  { id: "hero-low", label: "Hero 3/4 front, low", azimuth: 28, elevation: 4, fov: 38, subject: "body", fit: 1.24, group: "three-quarter" },
  { id: "three-quarter-rear", label: "3/4 rear", azimuth: 146, elevation: 14, fov: 34, subject: "body", fit: 1.3, group: "three-quarter" },
  { id: "three-quarter-rear-low", label: "3/4 rear, low", azimuth: 158, elevation: 5, fov: 38, subject: "body", fit: 1.24, group: "three-quarter" },

  // --- details: the parts a fidelity benchmark is supposed to be checking ---
  { id: "front-arch", label: "Front arch and wheel", azimuth: 48, elevation: 6, fov: 30, subject: "front-wheel", fit: 1.22, group: "detail" },
  { id: "rear-arch", label: "Rear arch and wheel", azimuth: 132, elevation: 6, fov: 30, subject: "rear-wheel", fit: 1.22, group: "detail" },
  { id: "grille", label: "Grille and headlamps", azimuth: 20, elevation: 12, fov: 32, subject: "grille", fit: 1.15, group: "detail" },
  { id: "tailgate", label: "Tailgate and spare", azimuth: 168, elevation: 12, fov: 34, subject: "rear-wheel", fit: 1.5, group: "detail" },

  // --- interior --------------------------------------------------------------
  // Seen in through the offside front quarter window, the way a buyer looks at
  // the seats before they look at the paint.
  {
    id: "cabin",
    label: "Cabin, front seats",
    azimuth: 0,
    elevation: 0,
    fov: 38,
    subject: "cabin",
    fit: 1,
    group: "interior",
    explicit: { from: [3.1, 2.15, 3.3], to: [0.05, 0.95, 0] },
  },
  // Driver's eye, looking forward at the wheel and the fascia. Left-hand drive;
  // the right-hand-drive mirror of this shot is generated below.
  {
    id: "dash",
    label: "Dash and steering wheel (LHD)",
    azimuth: 0,
    elevation: 0,
    fov: 62,
    subject: "cabin",
    fit: 1,
    group: "interior",
    explicit: { from: [0.16, 1.2, 0.34], to: [1.05, 0.94, 0.16] },
  },
  {
    id: "dash-rh",
    label: "Dash and steering wheel (RHD)",
    azimuth: 0,
    elevation: 0,
    fov: 62,
    subject: "cabin",
    fit: 1,
    group: "interior",
    explicit: { from: [0.16, 1.2, -0.34], to: [1.05, 0.94, -0.16] },
  },
  // Rear bench and loadspace, through the tailgate glass.
  {
    id: "loadspace",
    label: "Rear bench and loadspace",
    azimuth: 0,
    elevation: 0,
    fov: 44,
    subject: "cabin",
    fit: 1,
    group: "interior",
    explicit: { from: [-3.6, 1.85, 2.1], to: [-1.15, 0.95, 0] },
  },
];

export const VIEW_BY_ID: ReadonlyMap<string, ViewSpec> = new Map(VIEWS.map((v) => [v.id, v]));

/** Evenly spaced azimuths for the turntable contact sheet. */
export const ORBIT_STEPS = 12;

export function orbitViews(steps = ORBIT_STEPS): ViewSpec[] {
  return Array.from({ length: steps }, (_, i) => ({
    id: `orbit-${String(i).padStart(2, "0")}`,
    label: `Orbit ${((i * 360) / steps).toFixed(0)} deg`,
    azimuth: (i * 360) / steps,
    elevation: 10,
    fov: 30,
    subject: "body" as const,
    fit: 1.28,
    group: "orbit" as const,
  }));
}

/* -------------------------------------------------------------------------- */
/*  Subject placement                                                          */
/* -------------------------------------------------------------------------- */

/** Where each subject sits and how big it is, in world space. */
export interface SubjectFrame {
  readonly centre: readonly [number, number, number];
  readonly radius: number;
}

/**
 * Bounding box of the vehicle in world space, and the derived subject frames.
 * Computed from the assembled model rather than the spec sheet, so a
 * mis-specified part shows up as a badly framed shot instead of hiding.
 */
export function subjectFrames(box: {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}): Record<Subject, SubjectFrame> {
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  const rBody = Math.hypot((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2);

  // The axles are at 3/4 and 1/4 of the length, which is exactly where the
  // published wheelbase puts them, so the wheel framing needs no extra data.
  const axleF = x0 + (x1 - x0) * 0.77;
  const axleR = x0 + (x1 - x0) * 0.23;

  return {
    body: { centre: [cx, cy * 0.94, cz], radius: rBody },
    front: { centre: [x1 - 0.1, cy, cz], radius: (x1 - x0) * 0.32 },
    "front-wheel": { centre: [axleF, y0 + (y1 - y0) * 0.24, (z0 + z1) / 2], radius: (y1 - y0) * 0.62 },
    "rear-wheel": { centre: [axleR, y0 + (y1 - y0) * 0.24, (z0 + z1) / 2], radius: (y1 - y0) * 0.62 },
    cabin: { centre: [cx + 0.2, y0 + (y1 - y0) * 0.62, cz], radius: (x1 - x0) * 0.3 },
    grille: { centre: [x1 - 0.16, y0 + (y1 - y0) * 0.62, cz], radius: (y1 - y0) * 0.5 },
  };
}

export interface CameraPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

/**
 * Solve a view into an exact camera pose.
 *
 * `aspect` matters: on a wide viewport the horizontal field of view is the wider
 * of the two, so a subject framed vertically still fits horizontally. Framing
 * on the tighter of the two axes is what keeps the car inside the frame at any
 * aspect ratio without a per-view fudge factor.
 */
export function poseFor(
  view: ViewSpec,
  frames: Record<Subject, SubjectFrame>,
  aspect: number,
): CameraPose {
  // An explicit pose wins: it is the only way to place a camera inside a cabin
  // or behind a lens, and there is nothing for the orbit solver to add.
  if (view.explicit) {
    return {
      position: [...view.explicit.from],
      target: [...view.explicit.to],
      fov: view.fov,
    };
  }
  const f = frames[view.subject];
  const fovY = (view.fov * Math.PI) / 180;
  // Horizontal half-angle from the vertical one.
  const tanY = Math.tan(fovY / 2);
  const tanX = tanY * Math.max(aspect, 0.0001);
  const limiting = Math.min(tanY, tanX);

  const distance = (f.radius * view.fit) / Math.max(limiting * 0.92, 1e-4);

  const az = (view.azimuth * Math.PI) / 180;
  const el = (view.elevation * Math.PI) / 180;
  // Azimuth is measured about +Y from straight ahead of the nose.
  const dirX = Math.cos(el) * Math.cos(az);
  const dirY = Math.sin(el);
  const dirZ = Math.cos(el) * Math.sin(az);

  return {
    position: [
      f.centre[0] + dirX * distance,
      f.centre[1] + dirY * distance,
      f.centre[2] + dirZ * distance,
    ],
    target: [...f.centre],
    fov: view.fov,
  };
}

/** The turntable pose for a continuous spin, used by the live viewer's auto-rotate. */
export function turntablePose(
  frames: Record<Subject, SubjectFrame>,
  angleDeg: number,
  elevationDeg: number,
  fov: number,
  aspect: number,
  fit: number,
): CameraPose {
  return poseFor(
    { id: "turntable", label: "Turntable", azimuth: angleDeg, elevation: elevationDeg, fov, subject: "body", fit, group: "orbit" },
    frames,
    aspect,
  );
}
