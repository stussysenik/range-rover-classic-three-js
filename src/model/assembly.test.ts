import { describe, expect, it } from "vitest";

/** Local alias so the region table above stays readable. */
type V3 = THREE.Vector3;
import * as THREE from "three";
import { createMaterials } from "../materials.ts";
import { buildExterior } from "./exterior.ts";
import { buildInterior } from "./interior.ts";
import { measureVehicle } from "../measure.ts";
import { LENGTH } from "../specs/range-rover-classic.ts";

describe("assembly", () => {
  it("assembles within the published envelope", () => {
    const mats = createMaterials("draft");
    const car = buildExterior(mats);
    const interior = buildInterior(mats, "lh");
    car.root.add(interior.root);

    const offenders: string[] = [];
    car.root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const g = (o as THREE.Mesh).geometry;
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const size = b.getSize(new THREE.Vector3());
      const c = b.getCenter(new THREE.Vector3());
      // Anything reaching past the car by more than a metre is a construction
      // error, not a modelling choice.
      if (
        Math.abs(size.x) > LENGTH.value + 2 ||
        Math.abs(size.y) > 3 ||
        Math.abs(size.z) > 3 ||
        Math.abs(c.x) > LENGTH.value ||
        Math.abs(c.y) > 3 ||
        Math.abs(c.z) > 3
      ) {
        offenders.push(
          `${o.name}: size=${size.x.toFixed(2)},${size.y.toFixed(2)},${size.z.toFixed(2)} centre=${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)}`,
        );
      }
      const pos = g.attributes.position;
      if (!pos) {
        offenders.push(`${o.name}: geometry has no position attribute (${pos === undefined ? "empty" : "missing"})`);
        return;
      }
      const arr = pos.array as Float32Array;
      for (let i = 0; i < arr.length; i += 1) {
        if (!Number.isFinite(arr[i]!)) {
          offenders.push(`${o.name}: non-finite position at index ${i}`);
          return;
        }
      }
    });
    expect(offenders).toEqual([]);

    const report = measureVehicle(car);
    const fails = report.measurements.filter((m) => !m.pass);
    expect(fails.map((f) => `${f.label}: ${(f.measured * 1000).toFixed(0)} vs ${(f.expected * 1000).toFixed(0)}`)).toEqual([]);
  });

  it("keeps the arch liners domed over the wheels, not spread across the flanks", () => {
    const mats = createMaterials("draft");
    const car = buildExterior(mats);
    const liners = car.wheels.children.filter((c) => c.name.startsWith("arch-liner"));
    expect(liners).toHaveLength(4);
    car.root.updateWorldMatrix(true, true);
    for (const l of liners) {
      const g = (l as THREE.Mesh).geometry;
      g.computeBoundingBox();
      const wb = g.boundingBox!.clone().applyMatrix4(l.matrixWorld);
      const size = wb.getSize(new THREE.Vector3());
      // Across the car it must be narrow — a liner is a dome, not a disc.
      expect(size.z, `${l.name} width`).toBeLessThan(0.4);
      // Fore-aft it should be about the diameter of the arch opening.
      expect(size.x, `${l.name} length`).toBeGreaterThan(0.5);
      // And it must never reach the ground.
      expect(wb.min.y, `${l.name} below ground`).toBeGreaterThan(0.3);
    }
  });

  it("keeps the spares, mirrors and wipers inside a sane envelope", () => {
    const mats = createMaterials("draft");
    const car = buildExterior(mats);
    const box = new THREE.Box3().setFromObject(car.root);
    // Body width plus two mirrors: the mirrors are the only part allowed past
    // the published width, and the tailgate spare the only part past the tail.
    expect(box.max.z).toBeLessThan(1.25);
    expect(box.min.z).toBeGreaterThan(-1.25);
    expect(box.max.x).toBeLessThan(2.3);
    expect(box.min.y).toBeGreaterThan(-0.02);
  });
});

describe("shell winding", () => {
  /**
   * The painted shell is a closed surface, and a face on the wrong side of it
   * shades from the wrong end of the environment rather than looking like
   * geometry: a dark green car ends up with a brown bonnet and a lit floor, and
   * nothing in the image says "inverted winding". Each region of the shell
   * therefore gets an explicit outward condition, chosen so that the wheel-well
   * recesses — which are legitimately concave — are not flagged.
   */
  // The conditions are kept disjoint by height and lateral band, because the
  // same vertex legitimately belongs to two surfaces where they meet: the
  // tailgate's lower edge is both the tail face and the underbody, and the top
  // of the quarter light is both the side glass and the top surface. The nose
  // and tail bands are further restricted to the flat centre of the cap, since
  // out at the corners the surface turns through 90 degrees and a vertex there
  // belongs equally to the cap and to the flank. The flank band stops short of
  // the nose and tail tapers, and below the wing shoulder, for the same reason:
  // the top corner of a front wing genuinely faces up, and the top corner of the
  // tailgate genuinely faces up and rearward. The band that remains is the door
  // skin, which is unambiguously a flank everywhere on the vehicle.
  const REGIONS = [
    { name: "upper surfaces face up", test: (v: V3) => v.y > 1.7 && Math.abs(v.z) < 0.45, want: (n: V3) => n.y > 0.3 },
    { name: "underbody faces down", test: (v: V3) => v.y < 0.25 && Math.abs(v.x) < 2.1, want: (n: V3) => n.y < -0.3 },
    { name: "flanks face outboard", test: (v: V3) => Math.abs(v.x) < 1.9 && Math.abs(v.z) > 0.85 && v.y > 0.3 && v.y < 1.1, want: (n: V3, v: V3) => n.z * Math.sign(v.z) > 0.3 },
    { name: "nose faces forward", test: (v: V3) => v.x > 2.2 && Math.abs(v.z) < 0.5 && v.y > 0.35 && v.y < 0.95, want: (n: V3) => n.x > 0.3 },
    { name: "tail faces rearward", test: (v: V3) => v.x < -2.2 && Math.abs(v.z) < 0.5 && v.y > 0.35 && v.y < 0.95, want: (n: V3) => n.x < -0.3 },
  ];

  function checkShell(shell: THREE.Mesh, label: string): void {
    const pos = shell.geometry.attributes.position!.array as Float32Array;
    const nor = shell.geometry.attributes.normal!.array as Float32Array;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < pos.length; i += 3) {
      v.set(pos[i]!, pos[i + 1]!, pos[i + 2]!);
      n.set(nor[i]!, nor[i + 1]!, nor[i + 2]!);
      expect(n.length(), `${label} degenerate normal`).toBeGreaterThan(1e-6);
      for (const r of REGIONS) {
        if (r.test(v)) {
          const ok = r.want(n, v);
          if (!ok) {
            throw new Error(
              `${label}: ${r.name} violated at (${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}) ` +
                `normal (${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`,
            );
          }
        }
      }
    }
  }

  it("orients the painted shell outward", () => {
    checkShell(buildExterior(createMaterials("draft")).shell, "shell");
  });

  it("orients the glass shell outward", () => {
    checkShell(buildExterior(createMaterials("draft")).glass, "glass");
  });
});
