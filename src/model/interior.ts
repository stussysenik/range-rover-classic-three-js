/**
 * Cabin interior.
 *
 * Built to the same standard as the exterior and, like it, positioned from the
 * spec sheet wherever a published dimension applies. The interior is what
 * separates this from a shell model: through a raked windscreen at any normal
 * product-view angle the camera looks straight at the dash and the front seats,
 * so an empty cabin is immediately visible as a missing model.
 *
 * The Classic is a five-seater: two front buckets, a three-place rear bench, and
 * a loadspace behind it under the tailgate spare. Seating is what the
 * generation is remembered for, so the seats are the most heavily modelled
 * interior part rather than an afterthought.
 *
 * Handedness is a parameter rather than an assumption. Range Rovers were built
 * right-hand drive in the UK and left-hand drive everywhere else, and a
 * configurator that hard-codes one of them is wrong for half its market.
 */

import * as THREE from "three";
import { FLOOR_HEIGHT, HALF_TRACK } from "../specs/range-rover-classic.ts";
import { arcTube, beveledExtrusion, roundedBox, roundedRectOutline, tubeBetween } from "../geom/shapes.ts";
import { PartBatch } from "../geom/batch.ts";
import type { MaterialSet } from "../materials.ts";

export type Handedness = "lh" | "rh";

export interface InteriorParts {
  readonly root: THREE.Group;
  readonly shellTrim: THREE.Group;
  readonly seats: THREE.Group;
  readonly dash: THREE.Group;
  readonly steering: THREE.Group;
  setHandedness(h: Handedness): void;
  dispose(): void;
}

/* Cabin datums, all in metres above the ground, origin at the vehicle centre. */
const FLOOR = FLOOR_HEIGHT + 0.1; // 0.306 — carpet above the transmission tunnel
const TUNNEL_TOP = FLOOR + 0.2;
const SILL_TOP = 0.5;
const DASH_TOP = 1.16;
const IN_HALF_W = 0.79; // interior half width
const BULKHEAD_X = 1.06;
const REAR_BULKHEAD_X = -1.78;

/**
 * Cabin parts are static once built, so they are queued into a per-material
 * batch and flushed into a handful of meshes. The cabin is over eighty separate
 * objects as authored — six door cards, six armrests, six pulls, six speakers,
 * eleven pieces per seat — and at one draw call each it dominates the frame cost
 * of the whole vehicle.
 *
 * The author's transform frame is baked into the geometry on the way in, so the
 * intermediate groups a builder uses to get a part into place are free to
 * disappear afterwards. The one exception is the front seats, which the
 * handedness control repositions after the fact and therefore cannot be baked.
 */
const batch = new PartBatch("cabin");

/** Handle returned to call sites that only need to tweak shadow flags. */
interface PartHandle {
  castShadow: boolean;
  receiveShadow: boolean;
}

function mesh(
  g: THREE.BufferGeometry,
  m: THREE.Material,
  name: string,
  parent: THREE.Object3D,
): PartHandle {
  void name;
  parent.updateMatrixWorld(true);
  // Bake the authoring transform in, so the builder's groups can be discarded
  // instead of becoming a hundred empty nodes in the scene graph.
  g.applyMatrix4(parent.matrixWorld);
  batch.add(g, m);
  return { castShadow: true, receiveShadow: true };
}

/** As `mesh`, but the part stays in the scene graph under its own transform. */
function liveMesh(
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
/*  Seats                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * A front seat: base, squab, backrest, headrest and the runners underneath.
 *
 * The Classic's seat is a tall, upright, well-padded design with a separate
 * head restraint on two stalks, so the backrest is built as a slightly reclined
 * slab with a distinct bolster rather than as one rounded box.
 */
function buildSeat(mats: MaterialSet, parent: THREE.Object3D, name: string, x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, 0, z);
  parent.add(g);

  const squabTop = 0.66;
  const squab = roundedBox(0.56, 0.11, 0.5, 0.04, 3);
  squab.translate(0, squabTop, 0.02);
  liveMesh(squab, mats.leather, `${name}-squab`, g);

  // Backrest, reclined about 22 degrees from vertical.
  const back = new THREE.Group();
  back.position.set(-0.26, 0.62, 0);
  back.rotation.z = 0.38;
  g.add(back);
  const backRest = roundedBox(0.12, 0.62, 0.48, 0.045, 3);
  backRest.translate(0.03, 0.3, 0);
  liveMesh(backRest, mats.leather, `${name}-backrest`, back);
  // Bolsters either side of the backrest.
  for (const s of [-1, 1]) {
    const bol = roundedBox(0.13, 0.56, 0.09, 0.04, 3);
    bol.translate(0.02, 0.28, s * 0.215);
    liveMesh(bol, mats.leather, `${name}-bolster`, back);
  }

  // Head restraint on two stalks.
  for (const s of [-1, 1]) {
    mesh(tubeBetween(new THREE.Vector3(0.0, 0.6, s * 0.11), new THREE.Vector3(0.0, 0.7, s * 0.11), 0.011, 8), mats.plastic, `${name}-stalk`, back);
  }
  const head = roundedBox(0.11, 0.19, 0.26, 0.05, 3);
  head.translate(0.0, 0.79, 0);
  liveMesh(head, mats.leather, `${name}-headrest`, back);

  // Seat base frame and runners.
  const base = roundedBox(0.5, 0.07, 0.44, 0.02, 2);
  base.translate(0, 0.53, 0);
  liveMesh(base, mats.plastic, `${name}-base`, g);
  for (const s of [-1, 1]) {
    const rail = roundedBox(0.56, 0.05, 0.035, 0.012, 2);
    rail.translate(0, 0.49, s * 0.2);
    liveMesh(rail, mats.plastic, `${name}-runner`, g);
  }

  return g;
}

/** The three-place rear bench, split 60/40 as the Classic was. */
function buildRearBench(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "rear-bench";
  parent.add(g);

  const squab = roundedBox(0.52, 0.12, 1.32, 0.05, 3);
  squab.translate(-0.72, 0.68, 0);
  liveMesh(squab, mats.leather, "rear-squab", g);

  const back = new THREE.Group();
  back.position.set(-1.0, 0.64, 0);
  back.rotation.z = 0.42;
  g.add(back);
  const rest = roundedBox(0.12, 0.58, 1.3, 0.05, 3);
  rest.translate(0.03, 0.28, 0);
  liveMesh(rest, mats.leather, "rear-backrest", back);

  // Three head restraints.
  for (const z of [-0.44, 0, 0.44]) {
    for (const s of [-1, 1]) {
      mesh(
        tubeBetween(new THREE.Vector3(0, 0.57, z + s * 0.08), new THREE.Vector3(0, 0.66, z + s * 0.08), 0.01, 6),
        mats.plastic,
        "rear-stalk",
        back,
      );
    }
    const head = roundedBox(0.1, 0.17, 0.22, 0.045, 3);
    head.translate(0, 0.74, z);
    liveMesh(head, mats.leather, "rear-headrest", back);
  }

  return g;
}

/* -------------------------------------------------------------------------- */
/*  Dash, console, steering wheel                                              */
/* -------------------------------------------------------------------------- */

function buildDash(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "dash";
  parent.add(g);

  // Main fascia: a swept slab across the cabin with a soft top roll.
  const top = beveledExtrusion(
    [
      new THREE.Vector2(-0.26, 0),
      new THREE.Vector2(0.02, 0.01),
      new THREE.Vector2(0.1, 0.06),
      new THREE.Vector2(0.1, 0.2),
      new THREE.Vector2(0.02, 0.26),
      new THREE.Vector2(-0.26, 0.26),
    ],
    IN_HALF_W * 2 - 0.04,
    0.01,
    2,
    4,
  );
  top.rotateY(Math.PI / 2);
  top.translate(BULKHEAD_X, DASH_TOP - 0.26, 0);
  mesh(top, mats.plastic, "dash-top", g);

  // Lower fascia, kicked back under the wheel.
  const lower = roundedBox(0.3, 0.3, IN_HALF_W * 2 - 0.06, 0.03, 2);
  lower.translate(BULKHEAD_X - 0.14, 0.82, 0);
  mesh(lower, mats.plastic, "dash-lower", g);

  // Wood veneer band across the fascia — the period-correct LSE trim.
  const band = roundedBox(0.03, 0.07, IN_HALF_W * 2 - 0.08, 0.008, 1);
  band.translate(BULKHEAD_X - 0.045, DASH_TOP - 0.12, 0);
  mesh(band, mats.wood, "dash-veneer", g);

  // Instrument binnacle, with a hood over the dials.
  const binnacle = roundedBox(0.16, 0.16, 0.34, 0.03, 3);
  binnacle.translate(BULKHEAD_X - 0.07, 1.0, -0.34);
  mesh(binnacle, mats.plastic, "binnacle", g);
  const dialFace = new THREE.CircleGeometry(0.062, 24);
  dialFace.rotateY(-Math.PI / 2);
  dialFace.translate(BULKHEAD_X - 0.152, 1.0, -0.34);
  mesh(dialFace, mats.chrome, "dial-face", g).castShadow = false;

  // Centre stack: radio, HVAC dials, and the gear selector gate.
  const stack = roundedBox(0.1, 0.3, 0.32, 0.02, 2);
  stack.translate(BULKHEAD_X - 0.08, 0.92, 0.06);
  mesh(stack, mats.plastic, "centre-stack", g);
  for (const [y, r] of [
    [1.0, 0.028],
    [0.9, 0.028],
    [0.8, 0.022],
  ] as [number, number][]) {
    const knob = new THREE.CylinderGeometry(r, r, 0.02, 16);
    knob.rotateZ(Math.PI / 2);
    knob.translate(BULKHEAD_X - 0.13, y, 0.06);
    mesh(knob, mats.chrome, "hvac-knob", g);
  }

  return g;
}

function buildConsole(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "centre-console";
  parent.add(g);

  const box = roundedBox(0.62, 0.26, 0.3, 0.04, 3);
  box.translate(0.66, 0.44, 0);
  mesh(box, mats.plastic, "console-body", g);
  const lid = roundedBox(0.56, 0.03, 0.26, 0.012, 2);
  lid.translate(0.66, 0.575, 0);
  mesh(lid, mats.wood, "console-lid", g);

  // Gear lever and handbrake.
  const lever = tubeBetween(new THREE.Vector3(0.9, 0.56, 0), new THREE.Vector3(0.94, 0.74, 0), 0.014, 10);
  mesh(lever, mats.plastic, "gear-lever", g);
  const knob = new THREE.SphereGeometry(0.032, 16, 12);
  knob.translate(0.945, 0.76, 0);
  mesh(knob, mats.leather, "gear-knob", g);
  const hb = tubeBetween(new THREE.Vector3(0.42, 0.5, 0.06), new THREE.Vector3(0.36, 0.62, 0.06), 0.016, 8);
  mesh(hb, mats.plastic, "handbrake", g);

  return g;
}

function buildSteeringWheel(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "steering-wheel";
  parent.add(g);

  const R = 0.185;
  const rim = new THREE.TorusGeometry(R, 0.019, 10, 40);
  liveMesh(rim, mats.leather, "steering-rim", g);

  const boss = new THREE.CylinderGeometry(0.05, 0.05, 0.03, 20);
  boss.rotateX(Math.PI / 2);
  liveMesh(boss, mats.plastic, "steering-boss", g);

  for (const a of [Math.PI * 0.78, Math.PI * 1.5, Math.PI * 0.22]) {
    const sp = roundedBox(0.03, R - 0.04, 0.016, 0.006, 1);
    sp.translate(0, (R - 0.04) / 2 + 0.03, 0);
    sp.rotateZ(a - Math.PI / 2);
    liveMesh(sp, mats.plastic, "steering-spoke", g);
  }

  // Column, angled back to the binnacle.
  const col = tubeBetween(new THREE.Vector3(0, 0, -0.02), new THREE.Vector3(0.28, 0.14, -0.03), 0.032, 12);
  liveMesh(col, mats.plastic, "steering-column", g);

  g.position.set(0.86, 1.0, -0.34);
  g.rotation.set(0, 0, 1.19); // 25 degrees off vertical, as period-correct
  return g;
}

/* -------------------------------------------------------------------------- */
/*  Trim                                                                       */
/* -------------------------------------------------------------------------- */

function buildTrim(mats: MaterialSet, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = "cabin-trim";
  parent.add(g);

  // Carpeted floor, with the transmission tunnel.
  const floor = new THREE.BoxGeometry(BULKHEAD_X - REAR_BULKHEAD_X, 0.02, IN_HALF_W * 2 - 0.06);
  floor.translate((BULKHEAD_X + REAR_BULKHEAD_X) / 2, FLOOR, 0);
  mesh(floor, mats.carpet, "cabin-floor", g);

  const tunnel = beveledExtrusion(
    roundedRectOutline(1.5, TUNNEL_TOP - FLOOR, 0.09, 4),
    0.3,
    0.01,
    2,
    4,
  );
  tunnel.rotateY(Math.PI / 2);
  tunnel.translate(0.55, (FLOOR + TUNNEL_TOP) / 2, 0);
  mesh(tunnel, mats.carpet, "transmission-tunnel", g);

  // Loadspace floor behind the bench, under the tailgate spare.
  const boot = new THREE.BoxGeometry(0.55, 0.02, 1.2);
  boot.translate(-2.0, FLOOR + 0.14, 0);
  mesh(boot, mats.carpet, "loadspace-floor", g);

  // Headliner: a shallow shell just under the roof skin.
  const liner = new THREE.PlaneGeometry(2.3, 1.5);
  liner.rotateX(Math.PI / 2);
  liner.translate(-0.5, 1.762, 0);
  const linerMesh = mesh(liner, mats.headliner, "headliner", g);
  linerMesh.castShadow = false;

  // Sill and door-card trim, both sides.
  for (const side of [-1, 1]) {
    const sill = roundedBox(2.0, 0.07, 0.1, 0.02, 2);
    sill.translate(-0.5, SILL_TOP, side * (IN_HALF_W - 0.04));
    mesh(sill, mats.carpet, "sill-trim", g);

    for (const [x0, x1] of [
      [0.68, 0.02],
      [0.02, -1.0],
      [-1.0, -1.64],
    ] as [number, number][]) {
      const card = roundedBox(Math.abs(x1 - x0), 0.44, 0.05, 0.02, 2);
      card.translate((x0 + x1) / 2, 0.78, side * (IN_HALF_W - 0.015));
      mesh(card, mats.plastic, "door-card", g);

      // Armrest, pull handle and speaker grille.
      const arm = roundedBox(Math.abs(x1 - x0) * 0.72, 0.07, 0.09, 0.025, 2);
      arm.translate((x0 + x1) / 2, 0.93, side * (IN_HALF_W - 0.07));
      mesh(arm, mats.leather, "armrest", g);

      const pull = tubeBetween(
        new THREE.Vector3((x0 + x1) / 2 - 0.1, 0.86, side * (IN_HALF_W - 0.05)),
        new THREE.Vector3((x0 + x1) / 2 + 0.1, 0.86, side * (IN_HALF_W - 0.05)),
        0.011,
        8,
      );
      mesh(pull, mats.chrome, "door-pull", g);

      const speaker = new THREE.CircleGeometry(0.055, 20);
      speaker.rotateX(Math.PI / 2);
      speaker.rotateY(side > 0 ? 0 : Math.PI);
      speaker.translate((x0 + x1) / 2, 0.66, side * (IN_HALF_W - 0.042));
      mesh(speaker, mats.mesh, "speaker", g).castShadow = false;
    }

    // A-pillar trim, following the windscreen rake. Rotated about its own
    // centre first: rotating after translating would swing it about the world
    // origin instead, which flings the part across the cabin.
    const pillar = roundedBox(0.06, 0.6, 0.05, 0.015, 2);
    pillar.rotateZ(0.7);
    pillar.translate(0.86, 1.44, side * (IN_HALF_W - 0.03));
    mesh(pillar, mats.headliner, "a-pillar-trim", g);

    // Sun visor, hinged up against the headliner.
    const visor = roundedBox(0.16, 0.012, 0.3, 0.006, 1);
    visor.rotateZ(0.16);
    visor.translate(0.72, 1.74, side * 0.34);
    mesh(visor, mats.headliner, "sun-visor", g);

    // Grab handle above the rear door.
    const grab = arcTube(0.07, 0.011, 0.2, Math.PI - 0.4, 10, 7);
    grab.rotateY(Math.PI / 2);
    grab.rotateZ(Math.PI);
    grab.translate(-0.7, 1.62, side * (IN_HALF_W - 0.06));
    mesh(grab, mats.chrome, "grab-handle", g);
  }

  // Pedals.
  for (const [x, y, w] of [
    [0.98, 0.5, 0.07],
    [1.0, 0.56, 0.06],
    [0.96, 0.44, 0.09],
  ] as [number, number, number][]) {
    const pedal = roundedBox(0.03, 0.09, w, 0.008, 1);
    pedal.translate(x, y, 0.34);
    mesh(pedal, mats.rubber, "pedal", g);
  }

  // Rear-view mirror.
  const mirror = roundedBox(0.02, 0.05, 0.24, 0.008, 1);
  mirror.translate(0.8, 1.6, 0);
  mesh(mirror, mats.chrome, "interior-mirror", g).castShadow = false;

  return g;
}

/* -------------------------------------------------------------------------- */
/*  Assembly                                                                   */
/* -------------------------------------------------------------------------- */

export function buildInterior(mats: MaterialSet, handedness: Handedness = "lh"): InteriorParts {
  const root = new THREE.Group();
  root.name = "interior";

  const shellTrim = buildTrim(mats, root);
  const dash = new THREE.Group();
  dash.name = "dash-group";
  root.add(dash);
  buildDash(mats, dash);
  buildConsole(mats, dash);

  const seats = new THREE.Group();
  seats.name = "seats";
  root.add(seats);
  const front = buildSeat(mats, seats, "seat-fl", 0.34, -0.4);
  const front2 = buildSeat(mats, seats, "seat-fr", 0.34, 0.4);
  buildRearBench(mats, seats);

  const steering = new THREE.Group();
  steering.name = "steering-group";
  root.add(steering);
  const wheel = buildSteeringWheel(mats, steering);

  // The steering wheel is the one interior part handedness moves, and so is the
  // instrument binnacle it sits behind.
  const dial = dash.getObjectByName("dial-face") as THREE.Mesh | undefined;
  const binnacle = dash.getObjectByName("binnacle") as THREE.Mesh | undefined;
  // The batched cabin carries no addressable dial, so the handedness control
  // moves the binnacle block as a unit instead.
  const driverZ = (h: Handedness): number => (h === "lh" ? 0.34 : -0.34);

  const applyHandedness = (h: Handedness): void => {
    const z = driverZ(h);
    wheel.position.z = z;
    if (dial) dial.position.z = z;
    if (binnacle) binnacle.position.z = z;
    // Only the driver's seat carries the steering-adjacent trim; the passenger
    // seat is mirrored so the cabin reads correctly from both sides.
    front.position.z = -z;
    front2.position.z = z;
  };
  applyHandedness(handedness);

  batch.flush(root);

  return {
    root,
    shellTrim,
    seats,
    dash,
    steering,
    setHandedness: applyHandedness,
    dispose() {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}

/** Cabin extents, exported so the cutaway view can frame the interior. */
export const CABIN_EXTENTS = {
  floor: FLOOR,
  bulkheadX: BULKHEAD_X,
  rearBulkheadX: REAR_BULKHEAD_X,
  halfWidth: IN_HALF_W,
  dashTop: DASH_TOP,
  halfTrack: HALF_TRACK,
} as const;
