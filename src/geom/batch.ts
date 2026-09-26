/**
 * Part batching.
 *
 * A configurator that draws one call per bolt, washer and trim clip will pass a
 * triangle budget and still miss frame rate, because the cost of a draw call has
 * nothing to do with how many triangles it carries. The benchmark's first run
 * reported 471 draw calls for 187 000 triangles — about 1 100 triangles per call
 * — which is the signature of a model authored as hundreds of little objects
 * rather than as a handful of surfaces.
 *
 * So parts are accumulated per material as they are built and flushed into one
 * merged mesh each. Two things are deliberately not batched: anything whose
 * transform is animated, and anything the viewer needs to address by name at
 * runtime (a specific lamp, a specific door). Batching those would trade a real
 * capability — per-part visibility for the cutaway view, per-part colour for a
 * configurator — for a number on a dashboard.
 */

import * as THREE from "three";
import { mergeAll } from "../geom/shapes.ts";

interface Bucket {
  readonly material: THREE.Material;
  readonly geometries: THREE.BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
}

export class PartBatch {
  private readonly buckets = new Map<THREE.Material, Bucket>();
  private readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  /**
   * Queue a geometry against a material. Takes ownership: the geometry is
   * consumed and disposed by the flush, so callers must not reuse it.
   */
  add(geometry: THREE.BufferGeometry, material: THREE.Material, opts?: { shadows?: boolean }): void {
    const shadows = opts?.shadows ?? true;
    const key = material;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, geometries: [], castShadow: shadows, receiveShadow: shadows };
      this.buckets.set(key, bucket);
    }
    bucket.geometries.push(geometry);
    bucket.castShadow = bucket.castShadow && shadows;
    bucket.receiveShadow = bucket.receiveShadow && shadows;
  }

  /** How many merged meshes this batch will produce. */
  get size(): number {
    return this.buckets.size;
  }

  /**
   * Merge each bucket and attach the results to `parent`.
   * Returns the meshes by material, for callers that need to address one.
   */
  flush(parent: THREE.Object3D): Map<THREE.Material, THREE.Mesh> {
    const out = new Map<THREE.Material, THREE.Mesh>();
    for (const [material, bucket] of this.buckets) {
      if (bucket.geometries.length === 0) continue;
      const geometry = mergeAll(bucket.geometries);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${this.name}:${material.name}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      parent.add(mesh);
      out.set(material, mesh);
    }
    this.buckets.clear();
    return out;
  }
}

/** Short unique name for a batched part, so the scene graph stays readable. */
let counter = 0;
export function partName(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter.toString(36)}`;
}
