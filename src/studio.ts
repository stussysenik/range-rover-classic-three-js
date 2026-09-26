/**
 * Studio lighting rig.
 *
 * The environment is generated at runtime rather than downloaded as an HDR. That
 * is a deliberate constraint of this benchmark: the whole point is that
 * everything needed to judge the render is local, and a studio IBL is
 * reproducible pixel-for-pixel across machines, whereas a downloaded HDR is not.
 *
 * The rig is a conventional three-point-plus-cyclorama product setup:
 *   - a large overhead softbox, the main source and the source of the long
 *     highlight that runs down a car's roof and shoulder line;
 *   - a hard-ish key from the front left, which is what puts the shape of the
 *     front wing and the wheel arches into the image;
 *   - a broad low-intensity fill from the right, so the shadow side is not black;
 *   - two rim lights behind, which is what separates a dark car from a dark
 *     background;
 *   - a warm floor bounce, because a purely neutral rig makes metal read grey.
 *
 * The key also drives the only shadow-casting light. One caster keeps the
 * shadow pass cheap, and a product shot only ever wants one shadow anyway.
 */

import * as THREE from "three";
import type { QualityTier } from "./materials.ts";

export interface Studio {
  readonly group: THREE.Group;
  readonly key: THREE.DirectionalLight;
  readonly environment: THREE.Texture;
  readonly ground: THREE.Mesh;
  readonly floorTexture: THREE.Texture;
  setTier(tier: QualityTier): void;
  dispose(): void;
}

const TIER_SHADOW_MAP: Record<QualityTier, number> = {
  draft: 1024,
  balanced: 2048,
  reference: 4096,
};

/** A soft floor: a radial pool of light under the car, fading to the backdrop. */
function floorTexture(size = 512): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#0a0b0d";
  ctx.fillRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.04, size / 2, size / 2, size * 0.5);
  g.addColorStop(0, "#5c6169");
  g.addColorStop(0.35, "#33373d");
  g.addColorStop(1, "#14161a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * An emitter for the environment capture.
 *
 * `MeshBasicMaterial` is correct here rather than merely convenient: these are
 * light sources being captured into the IBL, not surfaces being lit, so they
 * must not respond to the room's own lighting. `level` scales the emitted
 * colour and is the only way to balance the rig.
 */
type Emitter = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

function softbox(w: number, h: number, level: number, colour: number): Emitter {
  const c = new THREE.Color(colour).multiplyScalar(level);
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
  );
}

/** Resize a panel about its centre and raise its output. */
function tune(panel: Emitter, scale: number, level = 1): Emitter {
  panel.scale.setScalar(scale);
  panel.material.color.multiplyScalar(level);
  return panel;
}

/**
 * Build the environment scene that gets pre-filtered into the IBL.
 * Kept separate from the visible scene: it exists only to be rendered once.
 */
function buildEnvironmentScene(): { scene: THREE.Scene; dispose(): void } {
  const scene = new THREE.Scene();
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  const track = <T extends THREE.BufferGeometry | THREE.Material>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // The room. Inverted, and dark, so the IBL has a floor and walls to bounce off
  // rather than a uniform black that would leave the paint with nothing to
  // reflect except the softboxes.
  const roomGeo = track(new THREE.BoxGeometry(26, 16, 26));
  const roomMat = track(
    new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 1, side: THREE.BackSide }),
  );
  const room = new THREE.Mesh(roomGeo, roomMat);
  room.position.y = 4;
  scene.add(room);

  // The room's interior runs from y = -4 to y = +12. Every emitter below has to
  // sit inside that box or it contributes nothing to the pre-filtered
  // environment: a softbox parked just above the ceiling lights the outside of
  // the room, which is what left the car's upper surfaces with no top light and
  // shading them from the warm floor bounce instead.
  const CEILING_Y = 9.5;

  // Ceiling wash — the broad top light a car body is designed to catch. This is
  // the single largest contributor to how the roof, bonnet and wings read.
  const ceil = softbox(20, 20, 11.0, 0xfffaf2);
  ceil.position.set(0, CEILING_Y, 0);
  ceil.rotation.x = Math.PI / 2;
  scene.add(ceil);

  // A second, narrower strip ahead of the windscreen puts a long highlight down
  // the bonnet and along the cant rail, which is what separates a modelled
  // surface from a flat one.
  const strip = softbox(3.0, 11, 5.0, 0xffffff);
  strip.position.set(0, CEILING_Y - 0.4, 3.2);
  strip.rotation.x = Math.PI / 2;
  scene.add(strip);

  // Key softbox, front left, high and slightly forward.
  const key = tune(softbox(9, 7, 1, 0xfff4e6), 1.6, 3.0);
  key.position.set(-5.5, 5.0, 5.0);
  key.lookAt(0, 1, 0);
  scene.add(key);

  // Fill, right, larger and dimmer.
  const fill = tune(softbox(11, 8, 1, 0xdce8ff), 1.8, 1.6);
  fill.position.set(7, 3.8, 1.5);
  fill.lookAt(0, 1, 0);
  scene.add(fill);

  // Rim strips behind, tall and narrow: these are what draw the edge highlight
  // along the roof and the rear quarter.
  for (const x of [-4.5, 4.5]) {
    const rim = tune(softbox(2.2, 6.5, 1, 0xffffff), 1, 3.2);
    rim.position.set(x, 3.2, -7.0);
    rim.lookAt(0, 1, 0);
    scene.add(rim);
  }

  // Warm floor bounce, just above the floor, facing up.
  const bounce = tune(softbox(16, 16, 1, 0x6f6558), 1, 0.22);
  bounce.position.set(0, 0.12, 0);
  bounce.rotation.x = -Math.PI / 2;
  scene.add(bounce);

  return {
    scene,
    dispose() {
      // Everything added to this scene exists only to be captured once, so the
      // whole graph is disposable and the sweep is deliberately blunt.
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const m = o.material;
          for (const mm of Array.isArray(m) ? m : [m]) mm.dispose();
        }
      });
      for (const d of disposables) d.dispose();
    },
  };
}

export function createStudio(renderer: THREE.WebGLRenderer, tier: QualityTier): Studio {
  const group = new THREE.Group();
  group.name = "studio";

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const env = buildEnvironmentScene();
  const envRT = pmrem.fromScene(env.scene, 0.02, 0.1, 100);
  const environment = envRT.texture;
  env.dispose();
  pmrem.dispose();

  // --- analytic lights ------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xbcd0ea, 0x2e2a24, 0.42);
  group.add(hemi);

  const key = new THREE.DirectionalLight(0xfff6ec, 2.4);
  key.position.set(-4.2, 5.6, 3.4);
  key.castShadow = true;
  key.shadow.mapSize.set(TIER_SHADOW_MAP[tier], TIER_SHADOW_MAP[tier]);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 22;
  // Tight frustum around the car. A loose frustum is the usual cause of soft,
  // blocky contact shadows on a product shot.
  key.shadow.camera.left = -3.4;
  key.shadow.camera.right = 3.4;
  key.shadow.camera.top = 3.2;
  key.shadow.camera.bottom = -3.2;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = tier === "reference" ? 3 : 1.5;
  key.target.position.set(0, 0.7, 0);
  group.add(key, key.target);

  const fill = new THREE.DirectionalLight(0xc8dcff, 0.9);
  fill.position.set(6, 2.6, 1.6);
  group.add(fill);

  for (const x of [-5, 5]) {
    const rim = new THREE.DirectionalLight(0xffffff, 1.5);
    rim.position.set(x, 2.4, -6);
    group.add(rim);
  }

  // --- cabin ---------------------------------------------------------------
  // The shell is a closed, shadow-casting surface, so the interior receives
  // almost nothing from the rig above. A product configurator is expected to
  // show a lit cabin — an unlit one reads as an empty shell, which is exactly
  // the impression the interior work exists to avoid. A short-range point light
  // keeps the spill local.
  const cabin = new THREE.PointLight(0xf2ece2, 3.2, 4.2, 2);
  cabin.position.set(0.15, 1.42, 0);
  group.add(cabin);

  const cabinRear = new THREE.PointLight(0xece4d6, 1.8, 3.2, 2);
  cabinRear.position.set(-1.25, 1.4, 0);
  group.add(cabinRear);

  // --- floor ----------------------------------------------------------------
  const ft = floorTexture();
  const groundGeo = new THREE.PlaneGeometry(40, 40);
  // A studio floor is a matte-to-satin surface. Anything glossier mirrors the
  // softboxes straight back at the camera as a blown-out white pool, which is
  // the classic giveaway of a product render that has not been looked at.
  const groundMat = new THREE.MeshStandardMaterial({
    map: ft,
    color: 0x9aa0a8,
    metalness: 0.0,
    roughness: 0.72,
    envMapIntensity: 0.22,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.name = "studio-floor";
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  return {
    group,
    key,
    environment,
    ground,
    floorTexture: ft,
    setTier(next: QualityTier) {
      const s = TIER_SHADOW_MAP[next];
      key.shadow.mapSize.set(s, s);
      key.shadow.radius = next === "reference" ? 3 : 1.5;
      key.shadow.map?.dispose();
      key.shadow.map = null;
    },
    dispose() {
      envRT.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      ft.dispose();
      key.shadow.map?.dispose();
    },
  };
}
