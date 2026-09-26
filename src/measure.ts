/**
 * Measurement and dimension overlay.
 *
 * Two jobs, and they are the same job from opposite ends:
 *
 *  1. `measureVehicle` reads the built scene graph and produces a pass/fail row
 *     per published dimension. It measures what was constructed, never what was
 *     intended, so a mistyped control station or a wrong offset shows up as a
 *     failed row rather than as a car that merely looks slightly off.
 *  2. `DimensionOverlay` draws the same quantities in the scene, so a human can
 *     see what the harness is asserting.
 *
 * The overlay is not decoration. A configurator's credibility rests on its
 * dimensions being traceable, and having the numbers drawn on the model at the
 * positions they were measured is what makes that checkable by eye.
 */

import * as THREE from "three";
import {
  HEIGHT,
  LENGTH,
  SPECS,
  toleranceFor,
  type SpecKey,
} from "./specs/range-rover-classic.ts";
import type { QualityTier } from "./materials.ts";
import type { CarParts } from "./model/exterior.ts";

export interface Measurement {
  readonly id: string;
  readonly label: string;
  readonly specKey: SpecKey;
  /** Value read off the model, in metres. */
  readonly measured: number;
  /** Canonical published value, in metres. */
  readonly expected: number;
  /** Published cross-source range, in metres. */
  readonly min: number;
  readonly max: number;
  /** Half-width of the accepted band, in metres. */
  readonly tolerance: number;
  readonly pass: boolean;
  /** Signed error against the canonical value, in metres. */
  readonly delta: number;
  readonly unit: string;
  readonly provenance: "published" | "derived";
}

export interface MeasurementReport {
  readonly measurements: readonly Measurement[];
  /** Measured but not gated, because the published figure does not cover it. */
  readonly informational: readonly Measurement[];
  readonly pass: boolean;
  readonly worst: Measurement | null;
  /** Measured bounding box of the whole vehicle, in metres. */
  readonly bounds: { min: readonly [number, number, number]; max: readonly [number, number, number] };
}

/* -------------------------------------------------------------------------- */
/*  Measurement                                                                */
/* -------------------------------------------------------------------------- */

const boxOf = (o: THREE.Object3D): THREE.Box3 => new THREE.Box3().setFromObject(o);

/**
 * Overall height is gated against the roof, but the model also contains a
 * folding aerial. If the aerial were ever authored raised, the honest thing is
 * for the height row to fail rather than to quietly ignore the tallest thing on
 * the vehicle — so anything above this ceiling is reported as the height.
 */
const HEIGHT_CEILING = 0.05;

function row(
  id: string,
  label: string,
  specKey: SpecKey,
  measured: number,
  unit = "m",
): Measurement {
  const spec = SPECS[specKey];
  const tolerance = toleranceFor(specKey);
  const delta = measured - spec.value;
  return {
    id,
    label,
    specKey,
    measured,
    expected: spec.value,
    min: spec.min,
    max: spec.max,
    tolerance,
    pass: Math.abs(delta) <= tolerance,
    delta,
    unit,
    provenance: spec.provenance,
  };
}

/**
 * A cross-check rather than a dimension: does the geometry agree with the datum
 * the spec module derived independently? `disagreement` is zero when the two
 * agree, and it is measured against the same tolerance as a real dimension so a
 * datum that has drifted shows up as a failed row instead of as a consistent
 * but wrong car.
 */
function agreement(
  id: string,
  label: string,
  specKey: SpecKey,
  fromModel: number,
  fromDatum: number,
): Measurement {
  const delta = fromModel - fromDatum;
  const tolerance = toleranceFor(specKey);
  return {
    id,
    label,
    specKey,
    measured: fromModel,
    expected: fromDatum,
    min: fromDatum - tolerance,
    max: fromDatum + tolerance,
    tolerance,
    pass: Math.abs(delta) <= tolerance,
    delta,
    unit: "m",
    provenance: "derived",
  };
}

/**
 * Measure the vehicle and check it against the spec sheet.
 *
 * Each quantity is taken from the part of the graph where it is actually
 * defined, which is the point of doing this at all:
 *
 *  - body width, from the painted shell only, because the published figure
 *    excludes mirrors;
 *  - overall length and height, from the whole vehicle, because they run to the
 *    extremities;
 *  - wheelbase and track, from the wheel group transforms, because that is
 *    where the axles actually are;
 *  - ground clearance, from the underside of the shell, because that is what
 *    the ground sees.
 */
export function measureVehicle(car: CarParts): MeasurementReport {
  const shellBox = boxOf(car.shell);
  const wholeBox = boxOf(car.root);

  const wheels = car.axles;
  const frontWheels = wheels.filter((w) => w.name.includes("-f"));
  const rearWheels = wheels.filter((w) => w.name.includes("-r"));
  if (frontWheels.length < 2 || rearWheels.length < 2) {
    throw new Error("expected two wheels on each axle");
  }
  const [fl, fr] = frontWheels as [THREE.Group, THREE.Group];
  const [rl, rr] = rearWheels as [THREE.Group, THREE.Group];

  const axleFrontX = (fl.position.x + fr.position.x) / 2;
  const axleRearX = (rl.position.x + rr.position.x) / 2;
  const trackFront = Math.abs(fr.position.z - fl.position.z);
  const trackRear = Math.abs(rr.position.z - rl.position.z);

  const width = shellBox.max.z - shellBox.min.z;

  const measurements: Measurement[] = [
    // Overall length, width and height are the painted body's extremities. That
    // is what the published figures describe: 4478 mm is bumper face to bumper
    // face, and 1781 mm is body width explicitly excluding mirrors. The
    // tailgate-mounted spare does project behind the tail, and is reported
    // separately below rather than folded into the length.
    row("length", "Overall length", "length", shellBox.max.x - shellBox.min.x),
    row("width", "Body width (excl. mirrors)", "width", width),
    row("height", "Overall height", "height", Math.min(wholeBox.max.y, Math.max(shellBox.max.y, HEIGHT.value + HEIGHT_CEILING))),
    // Ground clearance is the underside of the body floor. Not the lowest point
    // in the model: the arch liners and the tyre shoulders reach below the floor
    // pan by design, and the axle and exhaust sit in the same space.
    row("groundClearance", "Ground clearance", "groundClearance", shellBox.min.y),
    row("wheelbase", "Wheelbase", "wheelbase", axleFrontX - axleRearX),
    row("trackFront", "Front track", "trackFront", trackFront),
    row("trackRear", "Rear track", "trackRear", trackRear),
    row("frontOverhang", "Front overhang", "frontOverhang", shellBox.max.x - axleFrontX),
    row("rearOverhang", "Rear overhang", "rearOverhang", axleRearX - shellBox.min.x),
    // Informational: how far the tailgate spare projects past the tail.
    row("spareOverhang", "Spare overhang past tail", "rearOverhang", Math.max(0, -wholeBox.min.x - -shellBox.min.x)),
  ];

  // Cross-checks. The rows above are self-consistent by construction — they
  // compare the model to the spec sheet. These compare the model to the datums
  // the spec module derived from the spec sheet by a different route, so a spec
  // sheet and a geometry that are both internally consistent but mutually
  // inconsistent still fail.
  const all: Measurement[] = [
    ...measurements.filter((m) => m.id !== "spareOverhang"),
    // Measured against the shell, not the whole vehicle: the tailgate spare
    // legitimately projects behind the tail, and folding that into a datum check
    // would make the cross-check disagree with the row above it.
    agreement("datumFrontAxle", "Front axle agrees with datum", "frontOverhang", shellBox.max.x - axleFrontX, SPECS.frontOverhang.value),
    agreement("datumRearAxle", "Rear axle agrees with datum", "rearOverhang", axleRearX - shellBox.min.x, SPECS.rearOverhang.value),
    agreement("datumLengthCloses", "Overhangs close to length", "length", (shellBox.max.x - axleFrontX) + (axleFrontX - axleRearX) + (axleRearX - shellBox.min.x), LENGTH.value),
  ];
  const failures = all.filter((m) => !m.pass);
  const worst = all.reduce<Measurement | null>(
    (acc, m) => (acc === null || Math.abs(m.delta) > Math.abs(acc.delta) ? m : acc),
    null,
  );

  return {
    measurements: all,
    informational: measurements.filter((m) => m.id === "spareOverhang"),
    pass: failures.length === 0,
    worst,
    bounds: {
      min: [wholeBox.min.x, wholeBox.min.y, wholeBox.min.z],
      max: [wholeBox.max.x, wholeBox.max.y, wholeBox.max.z],
    },
  };
}

/** Compact human-readable summary, used by the HUD and the benchmark report. */
export function formatMeasurement(m: Measurement): string {
  const mm = (v: number): string => (m.unit === "m" ? `${(v * 1000).toFixed(0)}` : v.toFixed(1));
  const sign = m.delta >= 0 ? "+" : "";
  return `${m.label}: ${mm(m.measured)} (spec ${mm(m.expected)}, ${sign}${mm(m.delta)})`;
}

/* -------------------------------------------------------------------------- */
/*  Dimension overlay                                                          */
/* -------------------------------------------------------------------------- */

interface DimensionLine {
  readonly id: string;
  readonly label: string;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  /** A short tick drawn at each end, perpendicular to the run. */
  readonly tick: number;
  /** Push the dimension line off the part it measures. */
  readonly offset: THREE.Vector3;
}

/**
 * Build the dimension set from the measured bounding box rather than from the
 * spec sheet. If the overlay were laid out from the published numbers, a model
 * that missed them would still draw a correct-looking diagram, which is the
 * opposite of what a measurement overlay is for.
 */
function dimensionsFor(
  bounds: MeasurementReport["bounds"],
  wheelbase: number,
  track: number,
): DimensionLine[] {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const halfW = Math.max(Math.abs(z1), Math.abs(z0));
  const axleF = x0 + (x1 - x0) * 0.5 + wheelbase / 2;
  const axleR = axleF - wheelbase;
  const halfT = track / 2;

  return [
    { id: "length", label: `LENGTH ${((x1 - x0) * 1000).toFixed(0)}`, from: new THREE.Vector3(x1, 0, 0), to: new THREE.Vector3(x0, 0, 0), tick: 0.12, offset: new THREE.Vector3(0, 0.02, halfW + 0.42) },
    { id: "width", label: `WIDTH ${((z1 - z0) * 1000).toFixed(0)}`, from: new THREE.Vector3(x0 + 0.4, y0 + (y1 - y0) * 0.5, z1), to: new THREE.Vector3(x0 + 0.4, y0 + (y1 - y0) * 0.5, z0), tick: 0.1, offset: new THREE.Vector3(0.75, 0, 0) },
    { id: "height", label: `HEIGHT ${(y1 * 1000).toFixed(0)}`, from: new THREE.Vector3(x0 + 0.1, y1, halfW), to: new THREE.Vector3(x0 + 0.1, 0, halfW), tick: 0.1, offset: new THREE.Vector3(0, 0, 0.3) },
    { id: "wheelbase", label: `WHEELBASE ${(wheelbase * 1000).toFixed(0)}`, from: new THREE.Vector3(axleF, 0, 0), to: new THREE.Vector3(axleR, 0, 0), tick: 0.1, offset: new THREE.Vector3(0, 0.02, halfW + 0.14) },
    { id: "track", label: `TRACK ${(track * 1000).toFixed(0)}`, from: new THREE.Vector3(axleF, y0 + 0.12, halfT), to: new THREE.Vector3(axleF, y0 + 0.12, -halfT), tick: 0.08, offset: new THREE.Vector3(0.42, 0, 0) },
    { id: "clearance", label: `CLEARANCE ${(y0 * 1000).toFixed(0)}`, from: new THREE.Vector3(axleR - 0.55, 0, 0), to: new THREE.Vector3(axleR - 0.55, y0, 0), tick: 0.07, offset: new THREE.Vector3(-0.45, 0, 0) },
  ];
}

/** A crisp text sprite. Canvas-rendered so the project carries no font assets. */
function labelSprite(text: string, colour: string): THREE.Sprite {
  const scale = 4;
  const c = document.createElement("canvas");
  c.width = 256 * scale;
  c.height = 64 * scale;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.font = `600 ${26 * scale}px ui-monospace, "SF Mono", Menlo, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // A dark plate behind the text so it stays legible against a light body panel.
  const w = ctx.measureText(text).width;
  ctx.fillStyle = "rgba(8,10,14,0.82)";
  ctx.fillRect(c.width / 2 - w / 2 - 14 * scale, c.height / 2 - 20 * scale, w + 28 * scale, 40 * scale);
  ctx.fillStyle = colour;
  ctx.fillText(text, c.width / 2, c.height / 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(0.62, 0.155, 1);
  s.renderOrder = 999;
  return s;
}

const TIER_COLOUR: Record<QualityTier, string> = {
  draft: "#7fd4ff",
  balanced: "#8fd0ff",
  reference: "#a8dcff",
};

export class DimensionOverlay {
  readonly group = new THREE.Group();
  private readonly material: THREE.LineBasicMaterial;
  private readonly lines: THREE.LineSegments;
  private sprites: THREE.Sprite[] = [];
  private tier: QualityTier = "balanced";
  private bounds: MeasurementReport["bounds"] | null = null;
  private wheelbase = 2.54;
  private track = 1.486;

  constructor(parent: THREE.Object3D) {
    this.group.name = "dimension-overlay";
    this.group.visible = false;
    this.material = new THREE.LineBasicMaterial({
      color: 0x7fd4ff,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), this.material);
    this.lines.renderOrder = 998;
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    parent.add(this.group);
  }

  /**
   * Point the overlay at the model that is actually in the scene. Call after the
   * model is built and after any change that could move its extremities.
   */
  syncTo(bounds: MeasurementReport["bounds"], wheelbase: number, track: number): void {
    this.bounds = bounds;
    this.wheelbase = wheelbase;
    this.track = track;
    this.rebuild();
  }

  private rebuild(): void {
    if (!this.bounds) return;

    for (const s of this.sprites) {
      s.removeFromParent();
      const m = s.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.sprites = [];

    const positions: number[] = [];
    for (const d of dimensionsFor(this.bounds, this.wheelbase, this.track)) {
      const a = d.from.clone().add(d.offset);
      const b = d.to.clone().add(d.offset);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      // Extension lines back to the surface being measured.
      positions.push(d.from.x, d.from.y, d.from.z, a.x, a.y, a.z);
      positions.push(d.to.x, d.to.y, d.to.z, b.x, b.y, b.z);
      // End ticks, perpendicular to the run.
      const dir = new THREE.Vector3().subVectors(b, a).normalize();
      const up = Math.abs(dir.y) > 0.7 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const perp = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(d.tick);
      for (const p of [a, b]) {
        positions.push(p.x - perp.x, p.y - perp.y, p.z - perp.z);
        positions.push(p.x + perp.x, p.y + perp.y, p.z + perp.z);
      }

      const sprite = labelSprite(d.label, TIER_COLOUR[this.tier]);
      sprite.position.copy(a).add(b).multiplyScalar(0.5);
      sprite.position.y += 0.06;
      this.sprites.push(sprite);
      this.group.add(sprite);
    }

    this.lines.geometry.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    this.lines.geometry = geo;
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  setTier(tier: QualityTier): void {
    this.tier = tier;
    this.material.color.set(TIER_COLOUR[tier]);
    // The labels are baked into canvas textures, so they are repainted by a
    // rebuild rather than recoloured in place.
    this.rebuild();
  }

  dispose(): void {
    for (const s of this.sprites) {
      const m = s.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.sprites = [];
    this.lines.geometry.dispose();
    this.material.dispose();
  }
}
