/**
 * Station-loft engine.
 *
 * The body is defined the way a CAD loft is: a handful of *control stations*
 * along the length of the vehicle, each carrying semantic shape parameters, and
 * a resampler that turns those into a dense, smooth set of cross-sections which
 * are then stitched into a shell.
 *
 * Interpolation is monotone cubic Hermite (Fritsch–Carlson) rather than
 * Catmull-Rom. Catmull-Rom overshoots between close control stations, and an
 * overshoot in a half-width reads as a visible dent in the flank. PCHIP is
 * shape-preserving, so a width that increases then decreases stays that way.
 *
 * `shellLoft` additionally splits the stitched surface into one geometry per
 * material. That is how the window apertures get to be real holes with the cabin
 * visible through them, rather than dark decals painted on a solid flank: a face
 * is assigned to a material by its position in the loft, faces belonging to
 * glazing are pulled inward to form a recess, and the paint mesh simply does not
 * contain them.
 *
 * Units are metres throughout. +X is forward, +Y is up, +Z is to the driver's
 * right, with the origin on the ground at the longitudinal centre of the car.
 */

import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* -------------------------------------------------------------------------- */
/*  Monotone cubic interpolation (Fritsch–Carlson)                             */
/* -------------------------------------------------------------------------- */

/**
 * Build a monotone cubic interpolant over strictly ascending `xs`.
 * Values beyond the ends are clamped, which keeps flat regions flat (roof
 * height, sill height) instead of letting them drift.
 */
export function monotoneSpline(
  xs: readonly number[],
  ys: readonly number[],
): (x: number) => number {
  if (xs.length !== ys.length) {
    throw new Error(`spline length mismatch: ${xs.length} xs vs ${ys.length} ys`);
  }
  if (xs.length < 2) {
    const only = ys[0] ?? 0;
    return () => only;
  }
  for (let i = 1; i < xs.length; i += 1) {
    if (!(xs[i]! > xs[i - 1]!)) {
      throw new Error(`spline xs must be strictly ascending (index ${i})`);
    }
  }

  const n = xs.length;
  const h: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) h[i] = xs[i + 1]! - xs[i]!;

  // Secant slopes.
  const d: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) d[i] = (ys[i + 1]! - ys[i]!) / h[i]!;

  // Tangents. Endpoints are one-sided. Interior points take the weighted
  // harmonic mean of the two adjacent secants, which is the Fritsch-Carlson
  // shape-preserving construction: it reduces to the secant on a straight
  // segment and collapses to zero at a local extremum, so the curve can never
  // overshoot the data.
  const m: number[] = new Array(n);
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i += 1) {
    if (d[i - 1]! * d[i]! <= 0) {
      m[i] = 0;
    } else {
      const hm = h[i - 1]!;
      const hp = h[i]!;
      m[i] = (3 * (hm + hp)) / ((2 * hp + hm) / d[i - 1]! + (hp + 2 * hm) / d[i]!);
    }
  }

  return (x: number): number => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;

    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! <= x) lo = mid;
      else hi = mid;
    }

    const hSeg = h[lo]!;
    const t = (x - xs[lo]!) / hSeg;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * ys[lo]! + h10 * hSeg * m[lo]! + h01 * ys[lo + 1]! + h11 * hSeg * m[lo + 1]!;
  };
}

/* -------------------------------------------------------------------------- */
/*  Shell loft                                                                 */
/* -------------------------------------------------------------------------- */

/** Which material a face of the lofted shell belongs to. */
export type ShellMaterial = string;

export interface ShellLoftOptions {
  /**
   * Per-face material classifier. Receives the mid-X of the face's length
   * segment and the ring index of the face's lower vertex, and returns the
   * material key. `ringSize` is the number of points in every ring.
   */
  readonly classify: (x: number, ringIndex: number, ringSize: number) => ShellMaterial;
  /** Depth to recess the secondary materials into the primary skin, in metres. */
  readonly recess?: number;
  /** Which material is the outer skin (receives the end caps). */
  readonly skin: ShellMaterial;
  readonly capStart?: boolean;
  readonly capEnd?: boolean;
  /**
   * Average normals across coincident vertices, turning the shell from a field
   * of flat quads into a smooth skin.
   *
   * This is not a subtle improvement. Car bodywork is a continuous surface with
   * tight radii; a loft that emits one normal per quad bands every panel along
   * the station direction, and a car that bands is a car that reads as
   * low-poly no matter how good the silhouette is. The per-quad normals are
   * still used to decide winding, so the two requirements — correct orientation
   * and smooth shading — are separated cleanly.
   *
   * Only the skin is smoothed. A recessed glass shell is a thin panel with its
   * own boundary, and averaging its normals across that boundary points them at
   * nothing in particular — the glass shades like a sheet of bent foil. Paint
   * wants smoothing; a separate panel does not.
   */
  readonly smooth?: boolean;
}

/**
 * Weld coincident vertices and recompute normals from the welded mesh.
 *
 * Returns a new geometry; the input is left alone so the caller can decide
 * whether to keep it.
 */
function weldAndSmooth(source: THREE.BufferGeometry): THREE.BufferGeometry {
  // The weld considers every attribute, so the sweep marker is the crease
  // control: end-cap vertices carry 1 and swept-surface vertices carry 0, which
  // keeps the weld from merging the two and averaging a 90-degree edge into a
  // soft one. UV is dropped because the shell carries no texture map and
  // differing UVs would split vertices that genuinely coincide.
  const bare = new THREE.BufferGeometry();
  bare.setAttribute("position", source.getAttribute("position"));
  bare.setIndex(source.getIndex());
  const welded = mergeVertices(bare, 1e-5);
  if (welded === bare) {
    welded.computeVertexNormals();
    return welded;
  }
  welded.computeVertexNormals();
  bare.dispose();
  return welded;
}

export interface ShellResult {
  readonly geometries: ReadonlyMap<ShellMaterial, THREE.BufferGeometry>;
  readonly xs: readonly number[];
}

/**
 * Stitch rings into a shell and split it by material.
 *
 * Every ring must have the same number of points, in the same order, with the
 * same index meaning — that shared topology is the only reason the sections can
 * be stitched into quads at all.
 */
export function shellLoft(
  rings: readonly (readonly THREE.Vector2[])[],
  xs: readonly number[],
  opts: ShellLoftOptions,
): ShellResult {
  const nSec = rings.length;
  const ringSize = rings[0]!.length;
  if (nSec < 2) throw new Error("shellLoft needs at least two cross-sections");
  if (xs.length !== nSec) throw new Error("xs must align with rings");
  for (let s = 0; s < nSec; s += 1) {
    if (rings[s]!.length !== ringSize) {
      throw new Error(`ring ${s} has ${rings[s]!.length} points, expected ${ringSize}`);
    }
  }

  const recess = opts.recess ?? 0.008;

  // Section centroids, used to compute the inward direction for recessed
  // materials and for the end caps.
  const centroids: THREE.Vector2[] = rings.map((r) => {
    let z = 0;
    let y = 0;
    for (const p of r) {
      z += p.x;
      y += p.y;
    }
    return new THREE.Vector2(z / ringSize, y / ringSize);
  });

  interface Accum {
    pos: number[];
    nor: number[];
    uv: number[];
    /** 0 on the swept surface, 1 on the end caps. Kept through the weld. */
    crease: number[];
    idx: number[];
  }
  const acc = new Map<ShellMaterial, Accum>();
  const bucket = (m: ShellMaterial): Accum => {
    let a = acc.get(m);
    if (!a) {
      a = { pos: [], nor: [], uv: [], crease: [], idx: [] };
      acc.set(m, a);
    }
    return a;
  };
  // Primary skin owns the geometry regardless, so materials that are declared
  // but never classified still end up present in the result.
  bucket(opts.skin);

  // Section centroids for the end caps are recomputed from world X.
  const vert = (s: number, i: number, inset: number): THREE.Vector3 => {
    const p = rings[s]![i]!;
    const c = centroids[s]!;
    if (inset === 0) return new THREE.Vector3(xs[s]!, p.y, p.x);
    const dz = p.x - c.x;
    const dy = p.y - c.y;
    const len = Math.hypot(dz, dy) || 1;
    return new THREE.Vector3(xs[s]!, p.y - (dy / len) * inset, p.x - (dz / len) * inset);
  };

  for (let s = 0; s < nSec - 1; s += 1) {
    const xMid = (xs[s]! + xs[s + 1]!) / 2;
    for (let i = 0; i < ringSize; i += 1) {
      const j = (i + 1) % ringSize;
      const mat = opts.classify(xMid, i, ringSize);
      const isSkin = mat === opts.skin;
      const inset = isSkin ? 0 : recess;
      const a = vert(s, i, inset);
      const b = vert(s, j, inset);
      const c2 = vert(s + 1, j, inset);
      const d = vert(s + 1, i, inset);

      const target = bucket(mat);
      const base = target.pos.length / 3;

      // Winding must be decided against the section's outward direction, not
      // against any one world axis. A test on the sign of the X component gets
      // the roof, bonnet and underbody exactly backwards — their normals point
      // up or down — which shades them from the wrong end of the environment and
      // is why a green car ends up with a brown bonnet.
      //
      // `centroids` are Vector2 in (z, y); the vertices are world-space Vector3
      // with +X longitudinal and +Z lateral. Mixing the two up here silently
      // inverts every flank face.
      //
      // `nrm` is the normal of the a-b-d winding. When that already points
      // outward the quad keeps that winding; otherwise the winding is reversed,
      // and the stored normal is reversed with it. The attribute and the
      // winding must agree, because smoothing recomputes the normals from the
      // winding and would otherwise turn the whole shell inside out.
      const c = centroids[s]!;
      const outward = new THREE.Vector3(0, a.y - c.y, a.z - c.x);
      const nrm = new THREE.Vector3()
        .subVectors(b, a)
        .cross(new THREE.Vector3().subVectors(d, a));
      if (nrm.lengthSq() < 1e-18) nrm.set(1, 0, 0);
      nrm.normalize();
      const flip = nrm.dot(outward) < 0;
      if (flip) nrm.negate();

      const u0 = i / ringSize;
      const u1 = (i + 1) / ringSize;
      const v0 = s / (nSec - 1);
      const v1 = (s + 1) / (nSec - 1);

      const push = (p: THREE.Vector3, u: number, v: number): void => {
        target.pos.push(p.x, p.y, p.z);
        target.nor.push(nrm.x, nrm.y, nrm.z);
        target.uv.push(u, v);
        target.crease.push(0);
      };
      push(a, u0, v0);
      push(b, u1, v0);
      push(c2, u1, v1);
      push(d, u0, v1);

      // Corners are base+0=a, +1=b, +2=c2, +3=d.
      if (flip) target.idx.push(base, base + 3, base + 1, base + 3, base + 2, base + 1);
      else target.idx.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
    }
  }

  // End caps: fans around the section centroid. The nose and tail of the Classic
  // are blunt, so a flat cap is geometrically honest here rather than a cheat.
  const addCap = (s: number, flip: boolean): void => {
    const c = centroids[s]!;
    const target = bucket(opts.skin);
    const base = target.pos.length / 3;
    const n = new THREE.Vector3(flip ? -1 : 1, 0, 0);
    target.pos.push(xs[s]!, c.y, c.x);
    target.nor.push(n.x, n.y, n.z);
    target.uv.push(0.5, 0.5);
    target.crease.push(1);
    for (let i = 0; i < ringSize; i += 1) {
      const p = rings[s]![i]!;
      target.pos.push(xs[s]!, p.y, p.x);
      target.nor.push(n.x, n.y, n.z);
      target.uv.push(0.5 + (p.x - c.x) * 2, 0.5 + (p.y - c.y) * 2);
      target.crease.push(1);
    }
    for (let i = 0; i < ringSize; i += 1) {
      const a = base + 1 + i;
      const b = base + 1 + ((i + 1) % ringSize);
      if (flip) target.idx.push(base, a, b);
      else target.idx.push(base, b, a);
    }
  };
  if (opts.capStart ?? true) addCap(0, true);
  if (opts.capEnd ?? true) addCap(nSec - 1, false);

  const geometries = new Map<ShellMaterial, THREE.BufferGeometry>();
  for (const [key, a] of acc) {
    if (a.idx.length === 0) {
      geometries.set(key, new THREE.BufferGeometry());
      continue;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(a.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(a.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(a.uv, 2));
    g.setIndex(a.idx);
    const smoothThis = opts.smooth === true && key === opts.skin;
    if (smoothThis) {
      // The sweep marker rides along as a real attribute so the weld can see it.
      g.setAttribute("crease", new THREE.Float32BufferAttribute(a.crease, 1));
      const welded = weldAndSmooth(g);
      welded.deleteAttribute("crease");
      g.dispose();
      geometries.set(key, welded);
    } else {
      geometries.set(key, g);
    }
  }
  return { geometries, xs };
}

/* -------------------------------------------------------------------------- */
/*  Resampling control stations                                                */
/* -------------------------------------------------------------------------- */

/**
 * Turn sparse control stations into a dense, smooth set of rings.
 *
 * `controls` is a per-station record of shape parameters; `buildRing` turns one
 * sampled parameter set into a ring. The resampler handles interpolation so
 * callers keep full control of what a "section" means while still getting a
 * smooth skin.
 */
export function resampleStations<T extends object>(
  controls: readonly { readonly x: number; readonly params: T }[],
  ringCount: number,
  buildRing: (params: T, x: number) => THREE.Vector2[],
): { rings: THREE.Vector2[][]; xs: number[]; at: (x: number) => T } {
  const sorted = [...controls].sort((a, b) => a.x - b.x);
  const keys = Object.keys(sorted[0]!.params).filter(
    (k): k is keyof T & string => typeof (sorted[0]!.params as Record<string, unknown>)[k] === "number",
  );

  const splines = new Map<string, (x: number) => number>();
  for (const k of keys) {
    splines.set(
      k,
      monotoneSpline(
        sorted.map((c) => c.x),
        sorted.map((c) => (c.params as Record<keyof T & string, number>)[k]),
      ),
    );
  }

  const sample = (x: number): T => {
    const p: Record<string, number> = {};
    for (const k of keys) p[k] = splines.get(k)!(x);
    return p as T;
  };

  const x0 = sorted[0]!.x;
  const x1 = sorted[sorted.length - 1]!.x;
  const xs: number[] = [];
  for (let i = 0; i < ringCount; i += 1) xs.push(x0 + ((x1 - x0) * i) / (ringCount - 1));

  const rings = xs.map((x) => buildRing(sample(x), x));
  return { rings, xs, at: sample };
}
