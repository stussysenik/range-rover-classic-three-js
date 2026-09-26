import { describe, expect, it } from "vitest";
import {
  AXLE_FRONT_X,
  AXLE_REAR_X,
  LENGTH,
  SPECS,
  WIDTH,
  HEIGHT,
  assertSpecClosure,
  toleranceFor,
} from "../specs/range-rover-classic.ts";
import {
  ARCH,
  HALF_RING,
  CONTROL_STATIONS,
  RING_SIZE,
  assertBodyProportions,
  archLift,
  buildRing,
  deriveSection,
  classifyBodyFace,
  APERTURES,
} from "./body-section.ts";
import { resampleStations, monotoneSpline } from "../geom/loft.ts";
import type { SectionParams } from "./body-section.ts";
import * as THREE from "three";

const SECTIONS = 96;

function buildBody() {
  const { rings, xs } = resampleStations<SectionParams>(
    CONTROL_STATIONS.map((c) => ({ x: c.x, params: c.params })),
    SECTIONS,
    (p, x) => buildRing(deriveSection(p, x)),
  );
  return { rings, xs };
}

describe("spec sheet", () => {
  it("closes: front overhang + wheelbase + rear overhang === length", () => {
    expect(() => assertSpecClosure()).not.toThrow();
    const total = SPECS.frontOverhang.value + SPECS.wheelbase.value + SPECS.rearOverhang.value;
    expect(total).toBeCloseTo(LENGTH.value, 12);
  });

  it("places the axles symmetrically about the wheelbase, not about the origin", () => {
    expect(AXLE_FRONT_X - AXLE_REAR_X).toBeCloseTo(SPECS.wheelbase.value, 12);
    // The Classic has the shorter overhang at the front, so the front axle sits
    // nearer the nose than the rear axle sits to the tail.
    expect(AXLE_FRONT_X).toBeCloseTo(LENGTH.value / 2 - SPECS.frontOverhang.value, 12);
    expect(AXLE_FRONT_X).toBeGreaterThan(-AXLE_REAR_X);
  });

  it("gives every spec a tolerance at least as wide as the source disagreement", () => {
    for (const key of Object.keys(SPECS) as (keyof typeof SPECS)[]) {
      const t = toleranceFor(key);
      expect(t).toBeGreaterThanOrEqual((SPECS[key].max - SPECS[key].min) / 2);
    }
  });
});

describe("body proportions", () => {
  it("satisfies every structural assertion", () => {
    expect(() => assertBodyProportions()).not.toThrow();
  });

  it("stays inside the published envelope", () => {
    const { rings, xs } = buildBody();
    const box = new THREE.Box3();
    for (let s = 0; s < SECTIONS; s += 1) {
      for (const p of rings[s]!) {
        box.expandByPoint(new THREE.Vector3(xs[s]!, p.y, p.x));
      }
    }
    const size = box.getSize(new THREE.Vector3());
    expect(size.z).toBeLessThanOrEqual(WIDTH.value + 0.02);
    expect(size.x).toBeLessThanOrEqual(LENGTH.value + 0.02);
    expect(size.x).toBeGreaterThan(LENGTH.value - 0.2);
    expect(size.z).toBeGreaterThan(WIDTH.value - 0.05);

    // The body shell floats: its underside sits at the published ground
    // clearance and its roof at the published overall height. Measuring the
    // shell's own height would conflate the two, so assert the extents instead.
    expect(box.max.y).toBeGreaterThan(HEIGHT.value - 0.05);
    expect(box.max.y).toBeLessThanOrEqual(HEIGHT.max + 0.03);
    expect(box.min.y).toBeGreaterThanOrEqual(SPECS.groundClearance.value - 1e-6);
    expect(box.min.y).toBeLessThan(SPECS.groundClearance.value + 1e-6);

    // Length runs the full published span, nose to tail.
    expect(box.max.x).toBeCloseTo(LENGTH.value / 2, 2);
    expect(box.min.x).toBeCloseTo(-LENGTH.value / 2, 2);
  });

  it("produces rings of the declared size with no NaNs", () => {
    const { rings } = buildBody();
    for (const r of rings) {
      expect(r).toHaveLength(RING_SIZE);
      for (const p of r) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
      }
    }
  });

  it("has a monotone surface: no ring self-intersects vertically", () => {
    const { rings } = buildBody();
    for (const r of rings) {
      for (let i = 1; i < RING_SIZE / 2; i += 1) {
        expect(r[i]!.y).toBeGreaterThanOrEqual(r[i - 1]!.y - 1e-9);
      }
    }
  });

  it("lifts the rocker over both axles and nowhere else", () => {
    expect(archLift(AXLE_FRONT_X)).toBeCloseTo(1, 6);
    expect(archLift(AXLE_REAR_X)).toBeCloseTo(1, 6);
    expect(archLift(0)).toBe(0);
    // The arch crown clears the tyre by the declared service gap.
    expect(ARCH.crown).toBeGreaterThan(0.408);
  });

  it("keeps the arch openings clear of each other", () => {
    expect(AXLE_FRONT_X - ARCH.halfLen).toBeGreaterThan(AXLE_REAR_X + ARCH.halfLen);
  });
});

describe("window apertures", () => {
  it("glazes the side band only inside an aperture, and the windscreen only on the top surface", () => {
    // Mid front-door aperture, glazed side band, painted cant rail.
    expect(classifyBodyFace(0.3, 7)).toBe("glass");
    expect(classifyBodyFace(0.3, 12)).toBe("paint");
    // Mid B-pillar, both painted.
    expect(classifyBodyFace(-0.6, 8)).toBe("glass");
    expect(classifyBodyFace(0.0, 8)).toBe("paint");
    // Windscreen glazes the top surface but not the side band at the same X.
    expect(classifyBodyFace(0.85, 14)).toBe("glass");
    expect(classifyBodyFace(0.85, 10)).toBe("paint");
    // Bonnet and tailgate are solid.
    expect(classifyBodyFace(1.5, 14)).toBe("paint");
    expect(classifyBodyFace(-2.15, 14)).toBe("paint");
  });

  it("classifies mirror-symmetric faces identically", () => {
    // Ring index RING_SIZE - 8 holds the reflection of unique vertex 8, so the
    // face leaving it is the mirror of the one leaving unique vertex 7. The
    // classifier must agree on both, or one flank gets windows and the other
    // does not.
    for (const x of [0.3, 0.0, 0.85, 1.5, -1.2]) {
      for (let i = 0; i < HALF_RING - 1; i += 1) {
        const mirror = RING_SIZE - (i + 1);
        expect(classifyBodyFace(x, mirror), `x=${x} i=${i}`).toBe(classifyBodyFace(x, i));
      }
    }
  });

  it("has apertures that do not overlap", () => {
    const sorted = [...APERTURES].sort((a, b) => b.xMin - a.xMin);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1]!;
      const cur = sorted[i]!;
      if (prev.kind !== cur.kind) continue;
      expect(cur.xMax).toBeLessThanOrEqual(prev.xMin);
    }
  });

  it("keeps every aperture inside the control stations that define it", () => {
    const xs = CONTROL_STATIONS.map((c) => c.x);
    for (const a of APERTURES) {
      expect(a.xMin).toBeGreaterThan(Math.min(...xs));
      expect(a.xMax).toBeLessThan(Math.max(...xs));
    }
  });
});

describe("monotone spline", () => {
  it("does not overshoot between close control stations", () => {
    const s = monotoneSpline([0, 1, 2, 3], [0, 1, 1, 1]);
    for (let x = 0; x <= 3; x += 0.05) expect(s(x)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("clamps beyond its ends", () => {
    const s = monotoneSpline([0, 1], [2, 5]);
    expect(s(-10)).toBe(2);
    expect(s(10)).toBe(5);
  });

  it("rejects non-ascending knots", () => {
    expect(() => monotoneSpline([0, 1, 1], [1, 2, 3])).toThrow();
  });
});
