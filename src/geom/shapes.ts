/**
 * Geometry primitives shared by the exterior and interior builders.
 *
 * Deliberately thin wrappers over three.js: they exist to give every call site a
 * named, dimension-carrying signature (so a wheel is `wheel(spec)` rather than
 * fourteen numbers at the call site) and to centralise the few shapes that three
 * does not ship.
 */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

/** A box with a real bevel. Used for nearly every hard-surface interior part. */
export function roundedBox(
  w: number,
  h: number,
  d: number,
  radius = 0.01,
  segments = 3,
): THREE.BufferGeometry {
  const r = Math.min(radius, Math.min(w, Math.min(h, d)) / 2 - 1e-5);
  return new RoundedBoxGeometry(w, h, d, segments, Math.max(r, 1e-5));
}

/**
 * A prism swept from a 2D outline in the XY plane along Z, with a bevel on the
 * swept cap edges. This is the workhorse for panels, doors and light housings.
 */
export function beveledExtrusion(
  points: readonly THREE.Vector2[],
  depth: number,
  bevel = 0.006,
  bevelSegments = 2,
  curveSegments = 8,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i]!.x, points[i]!.y);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - bevel * 2, 1e-4),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments,
  });
  g.translate(0, 0, (depth - Math.max(depth - bevel * 2, 1e-4)) / 2);
  g.computeVertexNormals();
  return g;
}

/** A rounded-rectangle outline, for feeding `beveledExtrusion`. */
export function roundedRectOutline(
  w: number,
  h: number,
  r: number,
  segments = 5,
): THREE.Vector2[] {
  const rr = Math.min(r, Math.min(w, h) / 2);
  const hw = w / 2 - rr;
  const hh = h / 2 - rr;
  const pts: THREE.Vector2[] = [];
  const corners: [number, number, number][] = [
    [hw, hh, 0],
    [-hw, hh, Math.PI / 2],
    [-hw, -hh, Math.PI],
    [hw, -hh, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= segments; i += 1) {
      const a = a0 + (i / segments) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
    }
  }
  return pts;
}

/** A surface of revolution from a 2D profile in the (radius, height) plane. */
export function lathe(profile: readonly THREE.Vector2[], segments = 48, phiLength = Math.PI * 2): THREE.BufferGeometry {
  const pts = profile.map((p) => new THREE.Vector2(Math.max(p.x, 1e-5), p.y));
  const g = new THREE.LatheGeometry(pts, segments, 0, phiLength);
  g.computeVertexNormals();
  return g;
}

/** Cylinder aligned to an arbitrary axis, positioned at `from`. */
export function tubeBetween(
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  radialSegments = 16,
  capped = true,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, radialSegments, 1, !capped);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5),
    q,
    new THREE.Vector3(1, 1, 1),
  );
  g.applyMatrix4(m);
  return g;
}

/** A tapered cylinder between two points — cones, struts, exhaust tips. */
export function taperBetween(
  from: THREE.Vector3,
  to: THREE.Vector3,
  rFrom: number,
  rTo: number,
  radialSegments = 16,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(rTo, rFrom, len, radialSegments, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5),
      q,
      new THREE.Vector3(1, 1, 1),
    ),
  );
  return g;
}

/**
 * An arc of tube following a circular arc in the XY plane, used for the wheel
 * arch lips and the wheel-well liners.
 */
export function arcTube(
  radius: number,
  thickness: number,
  startAngle: number,
  sweep: number,
  segments = 28,
  radialSegments = 10,
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = startAngle + (i / segments) * sweep;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, segments, thickness, radialSegments, false);
}

/**
 * A tyre: a lathe of the real 205R16 casing profile, so the sidewall bulge and
 * the tread crown are geometric rather than a plain torus.
 */
export function tyreGeometry(outerRadius: number, sectionWidth: number, rimRadius: number): THREE.BufferGeometry {
  const hw = sectionWidth / 2;
  // The sidewall bulges a little past the nominal section width, so the widest
  // point of the tyre is a little outside the tread face. `outerRadius` is the
  // crown radius and is the largest value in the profile: getting this wrong
  // produces a wheel that looks like a wheel but rolls at the wrong diameter,
  // which quietly moves the arch and the ride height with it.
  const sidewall = rimRadius + (outerRadius - rimRadius) * 0.16;
  const bulge = Math.min(hw * 1.06, sidewall * 0.97);
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rimRadius, -hw * 0.78),
    new THREE.Vector2(rimRadius + 0.008, -hw * 0.8),
    new THREE.Vector2(sidewall, -hw * 0.92),
    new THREE.Vector2(bulge, -hw * 0.62),
    new THREE.Vector2(outerRadius * 0.995, -hw * 0.3),
    new THREE.Vector2(outerRadius, 0),
    new THREE.Vector2(outerRadius * 0.995, hw * 0.3),
    new THREE.Vector2(bulge, hw * 0.62),
    new THREE.Vector2(sidewall, hw * 0.92),
    new THREE.Vector2(rimRadius + 0.008, hw * 0.8),
    new THREE.Vector2(rimRadius, hw * 0.78),
    new THREE.Vector2(rimRadius * 0.985, 0),
  ];
  return lathe(profile, 56);
}

/**
 * Merge a list of geometries, disposing the sources.
 *
 * `mergeGeometries` demands that every input agree on its index and its
 * attribute set, and this project mixes generators freely: extrusions come out
 * non-indexed with no `uv`, lathes and tubes come out indexed with one. Rather
 * than force every call site to conform, normalise here — drop stray attributes,
 * add a zeroed `uv` where one is missing, and de-index the batch if it is mixed.
 */
export function mergeAll(geoms: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geoms.length === 0) throw new Error("mergeAll needs at least one geometry");
  if (geoms.length === 1) return geoms[0]!;

  const anyIndexed = geoms.some((g) => g.index !== null);
  const allIndexed = geoms.every((g) => g.index !== null);

  const prepared = geoms.map((g) => {
    let out = g;
    for (const name of Object.keys(out.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") {
        if (out === g) out = g.clone();
        out.deleteAttribute(name);
      }
    }
    if (!out.attributes.normal) out.computeVertexNormals();
    if (!out.attributes.uv) {
      if (out === g) out = g.clone();
      const n = out.attributes.position!.count;
      out.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (anyIndexed && !allIndexed && out.index) {
      const flat = out.toNonIndexed();
      if (out !== g) out.dispose();
      out = flat;
    }
    out.morphAttributes = {};
    return out;
  });

  const merged = mergeGeometries(prepared, false);
  for (let i = 0; i < prepared.length; i += 1) {
    if (prepared[i] !== geoms[i]) prepared[i]!.dispose();
    geoms[i]!.dispose();
  }
  if (!merged) throw new Error("mergeGeometries failed — mismatched attributes after normalisation");
  merged.computeBoundingBox();
  return merged;
}

// Local import kept at the bottom so the helpers above read first.
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
