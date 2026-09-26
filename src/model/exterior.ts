/**
 * Exterior assembly.
 *
 * The body shell comes from the loft in `body-section.ts`; everything bolted to
 * it is built here from the same spec sheet, positioned in the same coordinate
 * frame (origin on the ground at the longitudinal centre, +X forward).
 *
 * Every part that can be located from a published dimension is located from one.
 * The wheelbase puts the axles, the track puts the wheels, the tyre section and
 * rim diameter put the rolling radius, and the body width puts the flanks. That
 * is what makes the whole model checkable rather than eyeballed.
 */

import * as THREE from "three";
import {
  AXLE_FRONT_X,
  AXLE_HEIGHT,
  AXLE_REAR_X,
  FRONT_OVERHANG,
  FLOOR_HEIGHT,
  HALF_LENGTH,
  HALF_TRACK,
  HEIGHT,
  LENGTH,
  REAR_OVERHANG,
  RIM_DIAMETER,
  RIM_WIDTH,
  TYRE_OUTER_DIAMETER,
  TYRE_SECTION_WIDTH,
  WHEELBASE,
  WIDTH,
} from "../specs/range-rover-classic.ts";
import {
  APERTURES,
  ARCH,
  CONTROL_STATIONS,
  RING_SIZE,
  buildRing,
  classifyBodyFace,
  deriveSection,
} from "./body-section.ts";
import { resampleStations, shellLoft } from "../geom/loft.ts";
import { BodySurface } from "./surface.ts";
import {
  beveledExtrusion,
  lathe,
  mergeAll,
  roundedBox,
  roundedRectOutline,
  taperBetween,
  tubeBetween,
  tyreGeometry,
} from "../geom/shapes.ts";
import type { MaterialSet } from "../materials.ts";
import type { SectionParams } from "./body-section.ts";

/** Cross-sections in the body loft. 128 gives a 35 mm station pitch. */
export const BODY_SECTIONS = 128;

const TYRE_R = TYRE_OUTER_DIAMETER.value / 2;
const RIM_R = RIM_DIAMETER.value / 2;
const TYRE_W = TYRE_SECTION_WIDTH.value;
const RIM_HW = RIM_WIDTH.value / 2;

/** Named sub-roots on the model, so the viewer and the benchmark can address
 *  parts individually without walking the scene graph. */
export interface CarParts {
  readonly root: THREE.Group;
  readonly body: THREE.Group;
  readonly shell: THREE.Mesh;
  readonly glass: THREE.Mesh;
  readonly wheels: THREE.Group;
  readonly lights: THREE.Group;
  readonly trim: THREE.Group;
  readonly axles: readonly THREE.Group[];
  readonly bumperF: THREE.Mesh;
  readonly bumperR: THREE.Mesh;
  readonly spare: THREE.Group;
  readonly sideSteps: THREE.Group;
  readonly mirrors: readonly THREE.Group[];
}

/**
 * Exterior parts keep their own nodes. Several are positioned after creation, and
 * the cutaway view, the paint selector and the measurement report all address
 * them by name — so the draw-call saving is taken by merging within each
 * assembly rather than by batching across the model.
 */
function mesh(
  g: THREE.BufferGeometry,
  m: THREE.Material,
  name: string,
  parent: THREE.Object3D,
): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.name = name;
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  return o;
}

/* -------------------------------------------------------------------------- */
/*  Body shell                                                                 */
/* -------------------------------------------------------------------------- */

function buildShell(
  mats: MaterialSet,
  parent: THREE.Object3D,
): { shell: THREE.Mesh; glass: THREE.Mesh; surface: BodySurface } {
  const { rings, xs } = resampleStations<SectionParams>(
    CONTROL_STATIONS.map((c) => ({ x: c.x, params: c.params })),
    BODY_SECTIONS,
    (p, x) => buildRing(deriveSection(p, x)),
  );
  for (const r of rings) {
    if (r.length !== RING_SIZE) throw new Error(`ring size drift: ${r.length}`);
  }

  const { geometries } = shellLoft(rings, xs, {
    classify: (x, i) => classifyBodyFace(x, i),
    skin: "paint",
    recess: 0.014,
    smooth: true,
  });

  const shell = mesh(geometries.get("paint")!, mats.paint, "body-shell", parent);
  const glass = mesh(geometries.get("glass")!, mats.glass, "body-glass", parent);
  // Glass is a single-sided shell recessed behind the pillars; without a second
  // face it disappears when the camera drops below the beltline.
  (glass.material as THREE.Material).side = THREE.DoubleSide;
  glass.castShadow = false;
  mesh(geometries.get("shadow")!, mats.darkTrim, "body-underbody", parent).castShadow = false;

  for (const g of geometries.values()) g.computeBoundingBox();
  return { shell, glass, surface: new BodySurface(rings, xs) };
}

/* -------------------------------------------------------------------------- */
/*  Wheels                                                                     */
/* -------------------------------------------------------------------------- */

function buildWheel(mats: MaterialSet, parent: THREE.Object3D, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  parent.add(g);

  // One wheel is authored as seven separate parts — casing, barrel, spoke face,
  // lug nuts, disc, caliper. Across four wheels that is 28 draw calls for what
  // is three materials, so parts are merged per material inside the assembly
  // while the four assemblies stay independent.
  const rubber: THREE.BufferGeometry[] = [];
  const alloy: THREE.BufferGeometry[] = [];
  const bright: THREE.BufferGeometry[] = [];

  // --- tyre ----------------------------------------------------------------
  const tyre = tyreGeometry(TYRE_R, TYRE_W, RIM_R);
  // The lathe is authored around Y; rotate so the axle runs along Z.
  tyre.rotateX(Math.PI / 2);
  rubber.push(tyre);

  // --- rim barrel ----------------------------------------------------------
  const barrel = lathe(
    [
      new THREE.Vector2(RIM_R, -RIM_HW),
      new THREE.Vector2(RIM_R * 0.97, -RIM_HW * 0.84),
      new THREE.Vector2(RIM_R * 0.62, -RIM_HW * 0.58),
      new THREE.Vector2(RIM_R * 0.5, -RIM_HW * 0.34),
      new THREE.Vector2(RIM_R * 0.5, RIM_HW * 0.34),
      new THREE.Vector2(RIM_R * 0.66, RIM_HW * 0.62),
      new THREE.Vector2(RIM_R * 0.93, RIM_HW * 0.9),
      new THREE.Vector2(RIM_R, RIM_HW),
    ],
    40,
  );
  barrel.rotateX(Math.PI / 2);
  alloy.push(barrel);

  // --- 5-spoke face --------------------------------------------------------
  const faceZ = RIM_HW * 0.7;
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    const shape = roundedRectOutline(0.052, RIM_R * 1.42, 0.018, 3);
    const sp = beveledExtrusion(shape, 0.03, 0.006, 2, 4);
    sp.rotateX(-Math.PI / 2);
    sp.rotateY(a);
    sp.translate(0, 0, faceZ);
    alloy.push(sp);
  }
  // Centre boss, closing the hub.
  const boss = lathe(
    [
      new THREE.Vector2(0.001, 0.052),
      new THREE.Vector2(0.05, 0.05),
      new THREE.Vector2(0.072, 0.03),
      new THREE.Vector2(0.078, 0.0),
      new THREE.Vector2(0.078, -0.02),
    ],
    32,
  );
  boss.rotateX(Math.PI / 2);
  boss.translate(0, 0, faceZ + 0.012);
  alloy.push(boss);

  // Five lug bolts: a 5-spoke alloy on a Land Rover is a 5-stud pattern, and
  // the omission is the sort of detail that reads as "not modelled".
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    const lug = new THREE.CylinderGeometry(0.0125, 0.0125, 0.016, 6);
    lug.rotateX(Math.PI / 2);
    lug.translate(Math.cos(a) * 0.058, Math.sin(a) * 0.058, faceZ + 0.024);
    bright.push(lug);
  }

  // --- brake disc and caliper, visible through the spokes ------------------
  const disc = new THREE.CylinderGeometry(RIM_R * 0.72, RIM_R * 0.72, 0.018, 32);
  disc.rotateX(Math.PI / 2);
  bright.push(disc);

  const caliper = roundedBox(0.05, 0.13, 0.034, 0.012, 2);
  caliper.translate(-RIM_R * 0.56, 0.03, -0.01);
  alloy.push(caliper);

  mesh(mergeAll(rubber), mats.tyre, `${name}-rubber`, g);
  mesh(mergeAll(alloy), mats.brushedAlu, `${name}-alloy`, g);
  mesh(mergeAll(bright), mats.chrome, `${name}-bright`, g);

  return g;
}

/* -------------------------------------------------------------------------- */
/*  Wheel arch liners                                                          */
/* -------------------------------------------------------------------------- */

/**
 * The cavity behind each arch. On a real car this is a moulded liner; here it is
 * a half cylinder in a near-black BackSide material. Without it the arch reads
 * as a shallow scallop rather than a hole, because the body's inner wall is a
 * single surface with no depth behind it.
 */
function buildArchLiner(mats: MaterialSet, parent: THREE.Object3D, axleX: number, side: number): THREE.Mesh {
  // A liner is a dome over the tyre: its axis runs across the car (Z) and its
  // radius lies in the fore-aft/vertical plane (XY), capping the top half of the
  // opening. Getting the axis wrong makes it a disc standing on its edge around
  // the wheel, which is both visible at the flanks and the single largest
  // contributor to a wrong overall width.
  const r = Math.min(ARCH.crown - 0.03, ARCH.halfLen * 0.86);
  const g = new THREE.CylinderGeometry(r, r, TYRE_W + 0.08, 24, 1, true, 0, Math.PI);
  g.rotateX(Math.PI / 2); // axis Y -> Z
  g.rotateZ(Math.PI / 2); // and swing the covered half from +X round to +Y
  g.translate(axleX, ARCH.rockerY, side * (HALF_TRACK + 0.02));
  return mesh(g, mats.wheelWell, `arch-liner-${axleX > 0 ? "f" : "r"}${side > 0 ? "r" : "l"}`, parent);
}

/* -------------------------------------------------------------------------- */
/*  Lamps                                                                      */
/* -------------------------------------------------------------------------- */

function buildHeadlamp(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface, side: number): THREE.Group {
  const g = new THREE.Group();
  g.name = `headlamp-${side > 0 ? "r" : "l"}`;
  parent.add(g);

  // The Classic carries a combined lamp: a 7-inch round main beam inboard, an
  // indicator immediately outboard of it, and a sidelight wrapping the wing
  // corner. Three separate lenses on the wing, all standing proud of the panel.
  const R = 0.094;
  const lampY = 0.96;
  const lampZ = side * 0.56;
  const faceX = surface.frontX(lampZ, lampY);

  // Chrome rim, the strongest specular cue that says "lamp" and not "hole".
  const rim = lathe(
    [
      new THREE.Vector2(R * 0.92, 0),
      new THREE.Vector2(R, 0.008),
      new THREE.Vector2(R, 0.03),
      new THREE.Vector2(R * 0.9, 0.034),
    ],
    32,
  );
  const rimM = mesh(rim, mats.chrome, "headlamp-rim", g);
  rimM.rotation.z = -Math.PI / 2;
  rimM.rotation.y = side * 0.05;
  rimM.position.set(faceX + 0.004, lampY, lampZ);

  // Reflector: a dished chrome bowl, so the lamp has something bright behind it.
  const bowl = lathe(
    [
      new THREE.Vector2(0.004, 0.0),
      new THREE.Vector2(R * 0.34, -0.014),
      new THREE.Vector2(R * 0.62, -0.03),
      new THREE.Vector2(R * 0.86, -0.04),
      new THREE.Vector2(R * 0.9, -0.036),
    ],
    32,
  );
  const bowlM = mesh(bowl, mats.chrome, "headlamp-bowl", g);
  bowlM.rotation.z = -Math.PI / 2;
  bowlM.rotation.y = side * 0.05;
  bowlM.position.set(faceX - 0.026, lampY, lampZ);

  // Lens: enough opacity to catch the softbox and read as glass over chrome.
  const lens = lathe(
    [
      new THREE.Vector2(0.001, 0.006),
      new THREE.Vector2(R * 0.45, 0.004),
      new THREE.Vector2(R * 0.78, 0.0),
      new THREE.Vector2(R * 0.92, -0.006),
    ],
    32,
  );
  const lensM = mesh(lens, mats.headlamp, "headlamp-lens", g);
  lensM.rotation.z = -Math.PI / 2;
  lensM.rotation.y = side * 0.05;
  lensM.position.set(faceX, lampY, lampZ);

  // Indicator, outboard of the main lamp, its own chrome bezel.
  const indY = 0.99;
  const indZ = side * 0.73;
  const indX = surface.frontX(indZ, indY);
  const bezel = lathe(
    [
      new THREE.Vector2(0.052, 0),
      new THREE.Vector2(0.062, 0.01),
      new THREE.Vector2(0.062, 0.026),
      new THREE.Vector2(0.052, 0.03),
    ],
    24,
  );
  const bezM = mesh(bezel, mats.chrome, "indicator-bezel", g);
  bezM.rotation.z = -Math.PI / 2;
  bezM.position.set(indX + 0.004, indY, indZ);
  const indLens = lathe(
    [
      new THREE.Vector2(0.001, 0.008),
      new THREE.Vector2(0.03, 0.006),
      new THREE.Vector2(0.052, -0.002),
    ],
    24,
  );
  const indM = mesh(indLens, mats.indicator, "indicator-lens", g);
  indM.rotation.z = -Math.PI / 2;
  indM.position.set(indX, indY, indZ);

  // Sidelight on the wing corner, angled to follow the wrap of the panel.
  const sideY = 0.86;
  const sideZ = side * 0.79;
  const sideX = surface.frontX(sideZ, sideY);
  const sideLens = beveledExtrusion(roundedRectOutline(0.13, 0.055, 0.02, 3), 0.045, 0.007, 2, 4);
  const sideM = mesh(sideLens, mats.indicator, "sidelight", g);
  sideM.position.set(sideX - 0.028, sideY, sideZ);
  sideM.rotation.y = Math.PI / 2 + side * 0.22;
  sideM.rotation.z = side * 0.05;

  return g;
}

function buildTailLamp(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface, side: number): THREE.Group {
  const g = new THREE.Group();
  g.name = `taillamp-${side > 0 ? "r" : "l"}`;
  parent.add(g);

  // Tall vertical cluster on the rear wing: brake, tail, indicator and reverse
  // stacked in the one housing the Classic body side carries.
  const housingY = 1.0;
  const housingZ = side * 0.78;
  const tailX = surface.rearX(housingZ, housingY);
  const housing = roundedBox(0.06, 0.44, 0.14, 0.018, 3);
  housing.translate(tailX + 0.03, housingY, housingZ);
  mesh(housing, mats.plastic, "taillamp-housing", g).castShadow = false;

  const seg = (y: number, m: THREE.Material, h: number, name: string): void => {
    const s = roundedBox(0.028, h, 0.118, 0.01, 2);
    s.translate(surface.rearX(housingZ, y) - 0.012, y, housingZ);
    mesh(s, m, name, g).castShadow = false;
  };
  seg(1.14, mats.tailLamp, 0.1, "taillamp-brake");
  seg(1.03, mats.indicator, 0.09, "taillamp-indicator");
  seg(0.93, mats.tailLamp, 0.12, "taillamp-tail");
  seg(0.82, mats.reflector, 0.09, "taillamp-reverse");

  return g;
}

/* -------------------------------------------------------------------------- */
/*  Bumpers, grille, steps                                                    */
/* -------------------------------------------------------------------------- */

function buildBumpers(mats: MaterialSet, parent: THREE.Object3D) {
  // Front and rear bumpers are body-coloured with a dark rubbing strip, which
  // is the Classic's arrangement — not the all-black bar of a Defender.
  // The published length is bumper face to bumper face, so the bumpers have to
  // finish exactly on the body's extremities. Authored as plain boxes with the
  // outer face placed on the datum, rather than as rotated extrusions, so the
  // overhang is a number in the source rather than a consequence of a rotation.
  const depth = 0.12;
  const mk = (front: boolean) => {
    const outer = front ? HALF_LENGTH : -HALF_LENGTH;
    const g = roundedBox(depth, 0.135, WIDTH.value * 0.99, 0.04, 3);
    g.translate(outer - (front ? depth / 2 : -depth / 2), 0.6, 0);
    return g;
  };
  const bumperF = mesh(mk(true), mats.paint, "bumper-front", parent);
  const bumperR = mesh(mk(false), mats.paint, "bumper-rear", parent);

  // Rubbing strips, in dark textured plastic.
  const stripGeoms: THREE.BufferGeometry[] = [];
  for (const front of [true, false]) {
    const outer = front ? HALF_LENGTH : -HALF_LENGTH;
    const s = roundedBox(0.05, 0.055, WIDTH.value * 0.9, 0.018, 2);
    s.translate(outer - (front ? 0.022 : -0.022), 0.6, 0);
    stripGeoms.push(s);
    // Valance below the bar, in dark textured plastic. Without it the front
    // reads as a single slab from the bumper to the waist.
    const valance = roundedBox(0.055, 0.085, WIDTH.value * 0.88, 0.025, 2);
    valance.translate(outer - (front ? 0.045 : -0.045), 0.475, 0);
    stripGeoms.push(valance);
  }
  mesh(mergeAll(stripGeoms), mats.plastic, "bumper-strips", parent);

  return { bumperF, bumperR };
}

function buildGrille(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface) {
  const g = new THREE.Group();
  g.name = "grille";
  parent.add(g);

  // The Classic's grille is the vehicle's face: a chrome-edged rectangular
  // aperture with vertical body-coloured slats over a dark mesh. It has to sit
  // proud of the nose panel, not flush inside it, or it disappears.
  const grilleY = 1.07;
  const faceX = surface.frontX(0, grilleY);
  const W = 0.36;
  const H = 0.082;

  // A grille is a recess, not an applied box. Sitting the frame a few
  // millimetres *behind* the panel and running the slats forward of the mesh
  // gives the aperture depth; a frame standing proud of the nose instead reads
  // as a black crate bolted to the front, which is what it looked like before.
  const surround = roundedBox(0.04, H * 2 + 0.038, W * 2 + 0.038, 0.02, 3);
  surround.translate(faceX - 0.004, grilleY, 0);
  mesh(surround, mats.chrome, "grille-surround", g);

  // Aperture floor, shallow: a deep recess puts the slats in their own shadow
  // and the whole aperture collapses to a black rectangle no matter what colour
  // the slats are.
  const backing = new THREE.BoxGeometry(0.005, H * 1.7, W * 1.86);
  backing.translate(faceX - 0.019, grilleY, 0);
  mesh(backing, mats.mesh, "grille-mesh", g).castShadow = false;

  // Vertical slats in bright metal, close behind the frame so the key light
  // reaches them, and close enough together that they read as a grille rather
  // than as bars in a hole.
  const slats: THREE.BufferGeometry[] = [];
  const slatCount = 13;
  for (let i = 0; i < slatCount; i += 1) {
    const z = -W + 0.012 + (i / (slatCount - 1)) * (W * 2 - 0.024);
    const sl = roundedBox(0.014, H * 2 - 0.006, 0.021, 0.005, 1);
    sl.translate(faceX - 0.011, grilleY, z);
    slats.push(sl);
  }
  mesh(mergeAll(slats), mats.brushedAlu, "grille-slats", g);

  // Horizontal centre bar, which is what gives the Classic's grille its
  // characteristic split appearance.
  const bar = roundedBox(0.016, 0.014, W * 2 - 0.01, 0.005, 1);
  bar.translate(faceX - 0.009, grilleY, 0);
  mesh(bar, mats.chrome, "grille-bar", g);

  // Land Rover-style oval badge on the nose panel above the grille.
  const badge = lathe(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.03, 0.002),
      new THREE.Vector2(0.042, 0.008),
      new THREE.Vector2(0.043, 0.012),
    ],
    24,
  );
  const badgeM = mesh(badge, mats.chrome, "nose-badge", g);
  badgeM.rotation.z = -Math.PI / 2;
  badgeM.position.set(surface.frontX(0, grilleY + 0.16) + 0.002, grilleY + 0.16, 0);

  return g;
}

function buildSideSteps(mats: MaterialSet, parent: THREE.Object3D) {
  // Factory side steps sit low under the sills, which also usefully masks the
  // transition from the flat underbody to the rocker. Grouped on their own so
  // the cutaway view can drop them.
  const g = new THREE.Group();
  g.name = "side-steps";
  parent.add(g);
  const geoms: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const z = HALF_W_OUTER() - 0.08;
    const tread = roundedBox(1.94, 0.045, 0.16, 0.014, 2);
    tread.translate(-0.12, FLOOR_HEIGHT + 0.05, side * z);
    geoms.push(tread);
    for (const x of [0.6, -0.84]) {
      const arm = roundedBox(0.05, 0.13, 0.1, 0.012, 2);
      arm.translate(x, FLOOR_HEIGHT + 0.12, side * (HALF_W_OUTER() - 0.1));
      geoms.push(arm);
    }
  }
  mesh(mergeAll(geoms), mats.plastic, "step-treads", g);
  return g;
}

const HALF_W_OUTER = (): number => WIDTH.value / 2;

/* -------------------------------------------------------------------------- */
/*  Mirrors, handles, shut lines, wipers, exhaust, spare                       */
/* -------------------------------------------------------------------------- */

function buildMirror(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface, side: number): THREE.Group {
  const g = new THREE.Group();
  g.name = `mirror-${side > 0 ? "r" : "l"}`;
  parent.add(g);

  const stalkY = 1.24;
  const baseZ = side * (surface.sideZ(0.72, stalkY) - 0.01);
  const stalk = taperBetween(
    new THREE.Vector3(0.72, stalkY, baseZ),
    new THREE.Vector3(0.66, 1.3, side * (HALF_W_OUTER() + 0.1)),
    0.035,
    0.026,
    12,
  );
  mesh(stalk, mats.plastic, "mirror-stalk", g);

  const head = roundedBox(0.075, 0.115, 0.055, 0.02, 3);
  head.translate(0.655, 1.305, side * (HALF_W_OUTER() + 0.135));
  mesh(head, mats.plastic, "mirror-head", g);

  // Mirror glass. Faces rearward and slightly inboard, as a door mirror does.
  // A dark plate reads more like a mirror than a chrome one, and it avoids a
  // second transmissive material at every quality tier.
  const glass = roundedBox(0.008, 0.09, 0.13, 0.004, 1);
  glass.rotateY(side * -0.16);
  glass.translate(0.618, 1.305, side * (HALF_W_OUTER() + 0.135));
  mesh(glass, mats.mirror, "mirror-glass", g).castShadow = false;

  return g;
}

function buildDoorDetails(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface) {
  const g = new THREE.Group();
  g.name = "doors";
  parent.add(g);

  const beltY = 1.178;

  // Shut lines. A real door gap is 4-5 mm; rendering it as a recessed dark
  // strip is what separates a modelled car from a single moulded blob.
  const gaps: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    // Vertical shut lines.
    for (const x of [0.66, 0.04, -0.99, -1.63]) {
      const top = beltY + 0.02;
      const bottom = ARCH.rockerY + 0.02;
      const h = top - bottom;
      // Sit the strip on the flank at whatever half-width the shell has at this
      // station, so it follows the body rather than cutting through it.
      const v = roundedBox(0.008, h, 0.012, 0.002, 1);
      v.translate(x, bottom + h / 2, side * (surface.sideZ(x, bottom + h / 2) + 0.003));
      gaps.push(v);
    }
    // Horizontal shut line under the glass.
    const doorSpans: readonly (readonly [number, number])[] = [
      [0.66, 0.04],
      [0.04, -0.99],
      [-0.99, -1.63],
    ];
    for (const [x0, x1] of doorSpans) {
      const h = roundedBox(Math.abs(x1 - x0), 0.008, 0.012, 0.002, 1);
      h.translate((x0 + x1) / 2, beltY, side * (surface.sideZ((x0 + x1) / 2, beltY) + 0.003));
      gaps.push(h);
    }
  }
  mesh(mergeAll(gaps), mats.darkTrim, "door-shutlines", g).castShadow = false;

  // Handles: pull type, two per side, at the beltline.
  const handles: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (const x of [0.5, -0.55]) {
      const hy = beltY - 0.055;
      const hg = roundedBox(0.115, 0.026, 0.03, 0.008, 2);
      hg.translate(x, hy, side * (surface.sideZ(x, hy) + 0.014));
      handles.push(hg);
    }
  }
  mesh(mergeAll(handles), mats.chrome, "door-handles", g);

  return g;
}

function buildWipers(mats: MaterialSet, parent: THREE.Object3D, surface: BodySurface) {
  const g = new THREE.Group();
  g.name = "wipers";
  parent.add(g);
  const geoms: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    // Parked along the cowl, on the skin, the way a Classic's twin wipers sit.
    const base = new THREE.Vector3(1.14, surface.topY(1.14, side * 0.34) + 0.012, side * 0.3);
    const tip = new THREE.Vector3(1.02, surface.topY(1.02, side * 0.62) + 0.014, side * 0.62);
    geoms.push(tubeBetween(base, tip, 0.011, 8));
    const blade = tubeBetween(
      new THREE.Vector3(1.012, surface.topY(1.0, side * 0.72) + 0.016, side * 0.72),
      new THREE.Vector3(0.9, surface.topY(0.9, side * 0.4) + 0.016, side * 0.4),
      0.009,
      6,
    );
    geoms.push(blade);
  }
  mesh(mergeAll(geoms), mats.plastic, "wiper-arms", g);
  return g;
}

function buildRoofTrim(mats: MaterialSet, parent: THREE.Object3D) {
  const g = new THREE.Group();
  g.name = "roof-trim";
  parent.add(g);
  // Drip rails along the cant rails, which is what visually thickens the roof
  // edge and stops it reading as a knife line. They sit on the roof edge itself:
  // the roof is narrower than the body, so placing them at body half-width
  // leaves them hanging in mid-air beside the glass.
  const roofZ = 0.792;
  const geoms: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const rail = new THREE.CylinderGeometry(0.014, 0.014, 2.2, 10);
    rail.rotateZ(Math.PI / 2);
    rail.translate(-0.53, HEIGHT.value - 0.008, side * roofZ);
    geoms.push(rail);
  }
  // Aerial, folded down against the roof. The Classic's whip aerial is a
  // retractable mast; modelled raised, it would put the vehicle's tallest point
  // 200 mm above the published overall height and corrupt that measurement.
  const mast = tubeBetween(
    new THREE.Vector3(-1.44, 1.782, -0.52),
    new THREE.Vector3(-1.62, 1.786, -0.52),
    0.006,
    6,
  );
  geoms.push(mast);
  mesh(mergeAll(geoms), mats.plastic, "roof-details", g);
  return g;
}

function buildSpare(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "spare-wheel";
  parent.add(g);

  // Tailgate-mounted spare, a defining feature of the whole vehicle. It stands
  // upright against the tailgate, so its axis runs along the car's length: the
  // lathe axis (Y) has to be rotated onto X, not merely spun about Y.
  const spareX = -HALF_LENGTH - TYRE_W * 0.5;
  const spareY = 1.0;
  const tyre = mesh(tyreGeometry(TYRE_R, TYRE_W, RIM_R), mats.tyre, "spare-tyre", g);
  tyre.rotation.z = Math.PI / 2;
  tyre.position.set(spareX, spareY, 0);

  // Spokes share the tyre's orientation: the outline is turned into the YZ
  // plane, spun about X, then pushed out along X. A second rotation at mesh
  // level on top of this would tumble the whole assembly about the world origin
  // rather than about the hub, which is the classic way to lose a wheel.
  const geoms: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    const shape = roundedRectOutline(0.05, RIM_R * 1.4, 0.018, 3);
    const sp = beveledExtrusion(shape, 0.028, 0.006, 2, 4);
    sp.rotateY(Math.PI / 2);
    sp.rotateX(-a);
    sp.translate(spareX + TYRE_W * 0.42, spareY, 0);
    geoms.push(sp);
  }
  const hub = beveledExtrusion(roundedRectOutline(0.15, 0.15, 0.05, 4), 0.05, 0.008, 2, 4);
  hub.rotateY(Math.PI / 2);
  hub.translate(spareX + TYRE_W * 0.44, spareY, 0);
  geoms.push(hub);
  mesh(mergeAll(geoms), mats.brushedAlu, "spare-face", g);

  return g;
}

function buildUnderbody(mats: MaterialSet, parent: THREE.Object3D) {
  const g = new THREE.Group();
  g.name = "underbody";
  parent.add(g);

  const geoms: THREE.BufferGeometry[] = [];

  // Live axles. Solid axles front and rear are the Classic's running gear, and
  // seeing them under the car is most of what makes the ride height believable.
  for (const [axleX, r] of [
    [AXLE_FRONT_X, 0.052],
    [AXLE_REAR_X, 0.058],
  ] as [number, number][]) {
    const tube = new THREE.CylinderGeometry(r, r, HALF_TRACK * 1.86, 12);
    tube.rotateX(Math.PI / 2);
    tube.translate(axleX, AXLE_HEIGHT, 0);
    geoms.push(tube);
    // Differential / differential carrier, offset forward on the live axle.
    const diff = roundedBox(0.26, 0.24, 0.2, 0.05, 3);
    diff.translate(axleX, AXLE_HEIGHT, 0.02);
    geoms.push(diff);
  }

  // Exhaust: twin side pipes on the Classic, running back past the rear axle.
  for (const side of [-1, 1]) {
    geoms.push(
      tubeBetween(
        new THREE.Vector3(1.5, FLOOR_HEIGHT + 0.05, side * 0.28),
        new THREE.Vector3(-HALF_LENGTH + 0.12, 0.44, side * 0.42),
        0.028,
        12,
      ),
    );
    // Tailpipe tip.
    geoms.push(
      taperBetween(
        new THREE.Vector3(-HALF_LENGTH + 0.1, 0.44, side * 0.42),
        new THREE.Vector3(-HALF_LENGTH + 0.01, 0.45, side * 0.42),
        0.032,
        0.038,
        12,
      ),
    );
  }

  // Chassis rails, visible from below and through the side steps.
  for (const side of [-1, 1]) {
    const rail = roundedBox(LENGTH.value * 0.82, 0.075, 0.06, 0.012, 2);
    rail.translate(-0.1, FLOOR_HEIGHT + 0.11, side * 0.36);
    geoms.push(rail);
  }

  const m = mesh(mergeAll(geoms), mats.darkTrim, "chassis", g);
  m.castShadow = false;
  return g;
}

/* -------------------------------------------------------------------------- */
/*  Assembly                                                                   */
/* -------------------------------------------------------------------------- */

export function buildExterior(mats: MaterialSet): CarParts {
  const root = new THREE.Group();
  root.name = "range-rover-classic";

  const body = new THREE.Group();
  body.name = "body";
  root.add(body);

  const { shell, glass, surface } = buildShell(mats, body);

  const trim = new THREE.Group();
  trim.name = "trim";
  body.add(trim);

  buildBumpers(mats, trim);
  buildGrille(mats, trim, surface);
  buildSideSteps(mats, trim);
  buildDoorDetails(mats, trim, surface);
  buildWipers(mats, trim, surface);
  buildRoofTrim(mats, trim);

  const lights = new THREE.Group();
  lights.name = "lights";
  body.add(lights);
  for (const side of [-1, 1]) {
    buildHeadlamp(mats, lights, surface, side);
    buildTailLamp(mats, lights, surface, side);
  }

  const wheels = new THREE.Group();
  wheels.name = "wheels";
  body.add(wheels);
  const axles: THREE.Group[] = [];
  for (const [x, tag] of [
    [AXLE_FRONT_X, "f"],
    [AXLE_REAR_X, "r"],
  ] as [number, string][]) {
    for (const side of [-1, 1]) {
      const w = buildWheel(mats, wheels, `wheel-${tag}${side > 0 ? "r" : "l"}`);
      w.position.set(x, AXLE_HEIGHT, side * HALF_TRACK);
      if (side < 0) w.rotation.y = Math.PI;
      axles.push(w);
      buildArchLiner(mats, wheels, x, side);
    }
  }

  const mirrors: THREE.Group[] = [];
  for (const side of [-1, 1]) mirrors.push(buildMirror(mats, trim, surface, side));

  const spare = buildSpare(mats, body);
  const sideSteps = buildSideSteps(mats, body);
  buildUnderbody(mats, body);

  const bumperF = trim.getObjectByName("bumper-front") as THREE.Mesh | undefined;
  const bumperR = trim.getObjectByName("bumper-rear") as THREE.Mesh | undefined;
  if (!bumperF || !bumperR) throw new Error("bumpers missing from trim group");

  return {
    root,
    body,
    shell,
    glass,
    wheels,
    lights,
    trim,
    axles,
    bumperF,
    bumperR,
    spare,
    sideSteps,
    mirrors,
  };
}

/** Published dimensions the exterior builder consumed, for the report. */
export const EXTERIOR_SOURCES = {
  wheelbase: WHEELBASE.value,
  track: HALF_TRACK * 2,
  tyreDiameter: TYRE_OUTER_DIAMETER.value,
  tyreWidth: TYRE_W,
  bodyWidth: WIDTH.value,
  length: LENGTH.value,
  frontOverhang: FRONT_OVERHANG.value,
  rearOverhang: REAR_OVERHANG.value,
  apertures: APERTURES,
} as const;
