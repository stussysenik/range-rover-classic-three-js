import { describe, expect, it } from "vitest";
import { CONTROL_STATIONS, buildRing, deriveSection } from "./body-section.ts";
import { resampleStations } from "../geom/loft.ts";
import { BodySurface } from "./surface.ts";
import type { SectionParams } from "./body-section.ts";
import { HALF_LENGTH, HEIGHT } from "../specs/range-rover-classic.ts";
import { BODY_SECTIONS } from "./exterior.ts";

/**
 * The surface queries are how every bolt-on part finds the body: the headlamps
 * ask where the nose is at their own height and lateral offset, the grille asks
 * the same at the centreline. If a query returns a plausible-looking but wrong
 * station, the part does not vanish — it ends up embedded in the bodywork, which
 * looks like a modelling mistake rather than a maths one.
 */
function surface(): BodySurface {
  const { rings, xs } = resampleStations<SectionParams>(
    CONTROL_STATIONS.map((c) => ({ x: c.x, params: c.params })),
    BODY_SECTIONS,
    (p, x) => buildRing(deriveSection(p, x)),
  );
  return new BodySurface(rings, xs);
}

describe("body surface queries", () => {
  it("reports the nose at the leading edge, not somewhere in the middle of the car", () => {
    const s = surface();
    for (const y of [0.7, 0.9, 1.05]) {
      for (const z of [0, 0.3, 0.6]) {
        expect(s.frontX(z, y), `frontX(${z}, ${y})`).toBeCloseTo(HALF_LENGTH, 1);
      }
    }
  });

  it("reports the tail at the trailing edge", () => {
    const s = surface();
    for (const y of [0.7, 0.9]) {
      for (const z of [0, 0.4]) {
        expect(s.rearX(z, y), `rearX(${z}, ${y})`).toBeCloseTo(-HALF_LENGTH, 1);
      }
    }
  });

  it("reports a half-width that matches the published body width on the flanks", () => {
    const s = surface();
    // The widest point of the flank, well clear of both wheel arches.
    const z = s.sideZ(0, 1.0);
    expect(z).toBeGreaterThan(0.88);
    expect(z).toBeLessThanOrEqual(0.9065);
  });

  it("narrows the flank where the body is off the ends", () => {
    const s = surface();
    expect(s.sideZ(2.1, 0.9)).toBeLessThan(s.sideZ(0, 0.9));
  });

  it("reports a roof height that matches the published overall height at the centreline", () => {
    const s = surface();
    const roof = s.topY(0, 0);
    expect(roof).toBeGreaterThan(HEIGHT.value - 0.05);
    expect(roof).toBeLessThanOrEqual(HEIGHT.max + 0.02);
  });

  it("reports a lower bonnet than roof, and a roof that crowns at the centreline", () => {
    const s = surface();
    expect(s.topY(1.7, 0)).toBeLessThan(s.topY(0, 0));
    // The top surface falls as |z| grows: that is what a crowned roof is.
    expect(s.topY(0, 0.7)).toBeLessThan(s.topY(0, 0));
  });

  it("returns no flank at a height the body does not reach there", () => {
    const s = surface();
    expect(s.sideZ(0, 2.4)).toBe(0);
  });
});
