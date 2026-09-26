/**
 * Queries against the built body surface.
 *
 * The loft gives us a shell, but a shell alone is not enough to hang detail off:
 * the headlamps, grille, bumpers, handles and mirror stalks all need to sit *on*
 * the surface, and the surface is not a surface of revolution. A bumper authored
 * at a guessed X ends up buried inside the nose, and it looks like a modelling
 * bug because it is one — it just does not read as one at a glance.
 *
 * So the shell is interrogated directly. Given a target height and lateral
 * offset, `frontX` walks the cross-sections from the nose rearward and returns
 * the first station whose section encloses the point. Given a station and a
 * height, `sideZ` does the same outward through the flank. Both are a
 * point-in-polygon test per station, which is a few microseconds and only runs
 * at build time.
 *
 * The consequence is that a change to the control stations moves the detail with
 * the body, automatically, instead of requiring a matching hand edit that nobody
 * remembers to make.
 */

import * as THREE from "three";
import { RING } from "./body-section.ts";

/** A sampled section: a closed ring in the ZY plane at a known X. */
interface Section {
  readonly x: number;
  readonly pts: readonly THREE.Vector2[];
}

/** Even-odd point-in-polygon against a closed ring. */
function ringContains(pts: readonly THREE.Vector2[], z: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const zi = pts[i]!.x;
    const yi = pts[i]!.y;
    const zj = pts[j]!.x;
    const yj = pts[j]!.y;
    if (yi > y !== yj > y) {
      const t = (y - yi) / (yj - yi);
      if (z < zi + t * (zj - zi)) inside = !inside;
    }
  }
  return inside;
}

export class BodySurface {
  private readonly sections: readonly Section[];

  constructor(rings: readonly (readonly THREE.Vector2[])[], xs: readonly number[]) {
    this.sections = xs.map((x, i) => ({ x, pts: rings[i]! }));
    if (this.sections.length < 2) throw new Error("BodySurface needs at least two sections");
  }

  get firstX(): number {
    return this.sections[0]!.x;
  }

  get lastX(): number {
    return this.sections[this.sections.length - 1]!.x;
  }

  /**
   * The rearmost X at which the body still encloses (z, y) — i.e. the front face
   * of the vehicle at that point.
   *
   * Sections are stored in ascending X, so this walks them from the nose
   * rearward and returns the first hit. Walking forward from the middle instead
   * returns a station near the centre of the car, and everything placed with
   * that answer — grille, headlamps, badges — ends up buried in the bodywork.
   */
  frontX(z: number, y: number): number {
    for (let i = this.sections.length - 1; i >= 0; i -= 1) {
      const s = this.sections[i]!;
      if (s.x > 0 && ringContains(s.pts, z, y)) return s.x;
    }
    return this.lastX;
  }

  /** The tail face: the forward-most X at which the body still encloses the point. */
  rearX(z: number, y: number): number {
    for (let i = 0; i < this.sections.length; i += 1) {
      const s = this.sections[i]!;
      if (s.x < 0 && ringContains(s.pts, z, y)) return s.x;
    }
    return this.firstX;
  }

  /** Half-width of the flank at station x and height y, or 0 if outside. */
  sideZ(x: number, y: number): number {
    const idx = this.stationIndex(x);
    const s = this.sections[idx]!;
    if (!ringContains(s.pts, 0, y)) {
      // Above the belt the section is still a closed loop, so a point outside in
      // z at this height simply has no flank here.
      return 0;
    }
    // Walk outward from the centreline in the section's own ZY plane, then
    // bisect between the last inside sample and the first outside one. Twelve
    // bisection steps on a 2.4 m span resolves to well under a tenth of a
    // millimetre, which is finer than the shut-line gaps being placed on it.
    const limit = 1.2;
    const steps = 96;
    let lo = 0;
    for (let i = 1; i <= steps; i += 1) {
      const hi = (i / steps) * limit;
      if (ringContains(s.pts, hi, y)) {
        lo = hi;
        continue;
      }
      let a = lo;
      let b = hi;
      for (let k = 0; k < 12; k += 1) {
        const mid = (a + b) / 2;
        if (ringContains(s.pts, mid, y)) a = mid;
        else b = mid;
      }
      return a;
    }
    return 0;
  }

  /**
   * Height of the upper surface — bonnet, windscreen, roof or tailgate — at
   * station x and lateral offset z.
   *
   * Taken straight off the ring's top chain (canting rail, mid, centreline)
   * rather than by scanning for "high" vertices. Scanning picks up the rocker
   * and the wheel arch, which are also above the floor pan, and then reports the
   * roof as being at knee height.
   *
   * The top surface is crowned, so it is not a function of x alone: it falls as
   * |z| grows, and the chain is walked to find the bracketing pair.
   */
  topY(x: number, z: number): number {
    const pts = this.sections[this.stationIndex(x)]!.pts;
    const chain = [pts[RING.ROOF_RAIL]!, pts[RING.ROOF_MID]!, pts[RING.ROOF_CENTRE]!];
    const az = Math.abs(z);
    // Outboard of the cant rail there is no top surface at this station.
    if (az >= chain[0]!.x) return chain[0]!.y;
    for (let i = 0; i < chain.length - 1; i += 1) {
      const a = chain[i]!;
      const b = chain[i + 1]!;
      const lo = Math.min(a.x, b.x);
      const hi = Math.max(a.x, b.x);
      if (az <= hi && az >= lo) {
        const t = hi === lo ? 0 : (az - lo) / (hi - lo);
        return a.y + t * (b.y - a.y);
      }
    }
    return chain[chain.length - 1]!.y;
  }

  private stationIndex(x: number): number {
    const t = (x - this.firstX) / (this.lastX - this.firstX);
    const i = Math.round(t * (this.sections.length - 1));
    return Math.max(0, Math.min(this.sections.length - 1, i));
  }
}
