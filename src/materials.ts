/**
 * Material library.
 *
 * Two independent knobs:
 *
 *  - `PaintFinish` is aesthetic and user-facing (the catalogue the product page
 *    would offer).
 *  - `QualityTier` is the fidelity axis the benchmark sweeps. It trades real
 *    rendering cost for screen quality, which is exactly the axis a car
 *    configurator has to decide about, and exactly what a benchmark needs to
 *    report numbers for rather than adjectives.
 *
 * Every material is created once and shared. A configurator that clones
 * materials per mesh is the usual reason a configurator leaks GPU memory.
 */

import * as THREE from "three";

export type QualityTier = "draft" | "balanced" | "reference";

export const QUALITY_TIERS: readonly QualityTier[] = ["draft", "balanced", "reference"];

export type PaintFinish = "brindisi_green" | "beluga_black" | "nunavut_white" | "santorini_blue" | "aintree_grey";

export interface PaintSpec {
  readonly id: PaintFinish;
  readonly label: string;
  readonly color: number;
  readonly metalness: number;
  readonly roughness: number;
  readonly clearcoatRoughness: number;
}

export const PAINTS: Readonly<Record<PaintFinish, PaintSpec>> = {
  // Factory-accurate finishes for the Classic. Brindisi is a Nato/Wartime green
  // used on military-spec Land Rovers; the paint itself reads darker and less
  // saturated than a modern "matte green".
  // Automotive paint is a pigmented dielectric under a clearcoat, so metalness
  // stays near zero. Metallic paints get their sparkle from a flake layer in the
  // basecoat, not from a metal BRDF; driving metalness up here was costing most
  // of the diffuse response and rendering a dark green as near black.
  brindisi_green: { id: "brindisi_green", label: "Brindisi Green", color: 0x556b4a, metalness: 0.06, roughness: 0.38, clearcoatRoughness: 0.05 },
  beluga_black: { id: "beluga_black", label: "Beluga Black", color: 0x14171a, metalness: 0.08, roughness: 0.26, clearcoatRoughness: 0.035 },
  nunavut_white: { id: "nunavut_white", label: "Nunavut White", color: 0xdfe2e3, metalness: 0.04, roughness: 0.34, clearcoatRoughness: 0.07 },
  santorini_blue: { id: "santorini_blue", label: "Santorini Blue", color: 0x274a6d, metalness: 0.08, roughness: 0.32, clearcoatRoughness: 0.045 },
  aintree_grey: { id: "aintree_grey", label: "Aintree Grey", color: 0x6a6f74, metalness: 0.07, roughness: 0.33, clearcoatRoughness: 0.05 },
};

export const PAINT_LIST: readonly PaintSpec[] = Object.values(PAINTS);

export interface MaterialSet {
  readonly tier: QualityTier;
  /** Base env intensity, so the bench can scale IBL without losing the original. */
  baseEnvIntensity: number;
  readonly paint: THREE.MeshPhysicalMaterial;
  readonly glass: THREE.MeshPhysicalMaterial;
  readonly chrome: THREE.MeshStandardMaterial;
  readonly brushedAlu: THREE.MeshStandardMaterial;
  readonly darkTrim: THREE.MeshStandardMaterial;
  readonly rubber: THREE.MeshStandardMaterial;
  readonly plastic: THREE.MeshStandardMaterial;
  readonly tyre: THREE.MeshStandardMaterial;
  readonly leather: THREE.MeshPhysicalMaterial;
  readonly carpet: THREE.MeshStandardMaterial;
  readonly headliner: THREE.MeshStandardMaterial;
  readonly wood: THREE.MeshPhysicalMaterial;
  readonly headlamp: THREE.MeshPhysicalMaterial;
  readonly tailLamp: THREE.MeshPhysicalMaterial;
  readonly indicator: THREE.MeshStandardMaterial;
  readonly reflector: THREE.MeshStandardMaterial;
  readonly mesh: THREE.MeshStandardMaterial;
  readonly wheelWell: THREE.MeshStandardMaterial;
  readonly mirror: THREE.MeshStandardMaterial;
  readonly shadowCatcher: THREE.MeshStandardMaterial;
  readonly ghost: THREE.MeshBasicMaterial;
  dispose(): void;
}

const TIER_SETTINGS: Record<
  QualityTier,
  { transmission: boolean; shadowMap: number; normalScale: number; anisotropy: number; envIntensity: number }
> = {
  // No transmission (the real glass refraction pass), small shadow map, no
  // anisotropic filtering. The tier you ship to a low-end mobile fallback.
  draft: { transmission: false, shadowMap: 1024, normalScale: 0.5, anisotropy: 1, envIntensity: 0.75 },
  // Transmission on at low sample count, mid shadow map. The default.
  balanced: { transmission: true, shadowMap: 2048, normalScale: 0.85, anisotropy: 4, envIntensity: 1 },
  // Full transmission resolution, large shadow map, full anisotropy, stronger IBL.
  reference: { transmission: true, shadowMap: 4096, normalScale: 1, anisotropy: 16, envIntensity: 1.25 },
};

/**
 * A cheap, deterministic speckle used as a roughness/bump break-up on plastics,
 * carpet and headliner. Without it large flat trim panels read as untextured
 * placeholder geometry, which is the single most common tell of a procedural
 * model. Generated on a canvas so the project carries no texture downloads.
 */
function speckleTexture(base: number, spread: number, size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size);
  let seed = 0x2f6e2b1;
  const rand = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < data.length; i += 1) {
    const n = (rand() - 0.5) * spread;
    data[i] = Math.max(0, Math.min(255, base + n * 255));
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createMaterials(tier: QualityTier, paint: PaintFinish = "brindisi_green"): MaterialSet {
  const t = TIER_SETTINGS[tier];
  const p = PAINTS[paint];

  const paintMat = new THREE.MeshPhysicalMaterial({
    name: `paint:${p.id}`,
    color: p.color,
    metalness: p.metalness,
    roughness: p.roughness,
    clearcoat: tier === "reference" ? 1 : 0.85,
    clearcoatRoughness: p.clearcoatRoughness,
    envMapIntensity: t.envIntensity,
    side: THREE.DoubleSide,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    name: "glass",
    color: 0xc2d4d6,
    metalness: 0,
    roughness: tier === "reference" ? 0.03 : 0.07,
    transmission: t.transmission ? 0.92 : 0,
    // Without the transmissive pass there is no refraction to carry the
    // reflections, so the stand-in leans on alpha and a low roughness. At 0.34
    // it read as a black hole in the greenhouse.
    opacity: t.transmission ? 1 : 0.3,
    transparent: true,
    ior: 1.52,
    thickness: 0.006,
    attenuationColor: new THREE.Color(0x7d9490),
    attenuationDistance: 0.35,
    envMapIntensity: t.envIntensity * 1.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const chrome = new THREE.MeshStandardMaterial({
    name: "chrome",
    color: 0xf0f2f4,
    metalness: 1,
    roughness: tier === "reference" ? 0.06 : 0.12,
    envMapIntensity: t.envIntensity * 1.4,
  });

  // The rim is the one bright, high-contrast element in the lower half of the
  // car. Left at a satin finish it disappears into the tyre, and the wheel arch
  // then reads as a dark hole rather than as a wheel.
  const brushedAlu = new THREE.MeshStandardMaterial({
    name: "brushedAlu",
    color: 0xd6dade,
    metalness: 0.88,
    roughness: 0.26,
    envMapIntensity: t.envIntensity * 1.25,
  });

  const darkTrim = new THREE.MeshStandardMaterial({
    name: "darkTrim",
    color: 0x1b1d1f,
    metalness: 0.35,
    roughness: 0.52,
    envMapIntensity: t.envIntensity * 0.8,
    side: THREE.DoubleSide,
  });

  const rubber = new THREE.MeshStandardMaterial({
    name: "rubber",
    color: 0x17181a,
    metalness: 0,
    roughness: 0.92,
    envMapIntensity: 0.35,
  });

  const plasticTex = speckleTexture(0.5, 0.24);
  const plastic = new THREE.MeshStandardMaterial({
    name: "plastic",
    color: 0x2a2c2f,
    metalness: 0.06,
    roughness: 0.66,
    roughnessMap: plasticTex,
    bumpMap: plasticTex,
    bumpScale: 0.0012 * t.normalScale,
    envMapIntensity: t.envIntensity * 0.7,
  });
  plasticTex.repeat.set(6, 6);

  const tyreTex = speckleTexture(0.86, 0.16);
  const tyre = new THREE.MeshStandardMaterial({
    name: "tyre",
    color: 0x1c1d20,
    metalness: 0,
    roughness: 0.95,
    bumpMap: tyreTex,
    bumpScale: 0.004 * t.normalScale,
    envMapIntensity: 0.25,
  });
  tyreTex.repeat.set(24, 8);

  const leatherTex = speckleTexture(0.48, 0.34);
  const leather = new THREE.MeshPhysicalMaterial({
    name: "leather",
    color: 0x6b5b4c,
    metalness: 0,
    roughness: 0.62,
    roughnessMap: leatherTex,
    bumpMap: leatherTex,
    bumpScale: 0.0022 * t.normalScale,
    sheen: tier === "reference" ? 0.35 : 0,
    sheenColor: new THREE.Color(0x8d7a63),
    sheenRoughness: 0.7,
    envMapIntensity: t.envIntensity * 0.6,
  });
  leatherTex.repeat.set(8, 8);

  const carpetTex = speckleTexture(0.92, 0.12);
  const carpet = new THREE.MeshStandardMaterial({
    name: "carpet",
    color: 0x2b2724,
    metalness: 0,
    roughness: 1,
    bumpMap: carpetTex,
    bumpScale: 0.003 * t.normalScale,
    envMapIntensity: 0.3,
  });
  carpetTex.repeat.set(12, 12);

  const headliner = new THREE.MeshStandardMaterial({
    name: "headliner",
    color: 0xbdb6a8,
    metalness: 0,
    roughness: 0.94,
    envMapIntensity: 0.4,
    side: THREE.DoubleSide,
  });

  const woodTex = speckleTexture(0.3, 0.5);
  const wood = new THREE.MeshPhysicalMaterial({
    name: "wood",
    color: 0x4a3220,
    metalness: 0,
    roughness: 0.24,
    roughnessMap: woodTex,
    clearcoat: 0.9,
    clearcoatRoughness: 0.05,
    envMapIntensity: t.envIntensity,
  });
  woodTex.repeat.set(3, 1);

  const headlamp = new THREE.MeshPhysicalMaterial({
    name: "headlamp",
    color: 0xdfe8ee,
    metalness: 0,
    roughness: 0.06,
    transmission: t.transmission ? 0.86 : 0,
    // Alpha-blended at only 45% there was nothing behind the lens to catch, so
    // the lamps vanished into the wing at the tier most people will run.
    opacity: t.transmission ? 1 : 0.62,
    transparent: true,
    thickness: 0.01,
    ior: 1.49,
    envMapIntensity: t.envIntensity * 1.5,
    side: THREE.DoubleSide,
  });

  const tailLamp = new THREE.MeshPhysicalMaterial({
    name: "tailLamp",
    color: 0x8c0d0d,
    metalness: 0,
    roughness: 0.1,
    transmission: t.transmission ? 0.5 : 0,
    opacity: t.transmission ? 1 : 0.82,
    transparent: true,
    emissive: new THREE.Color(0x350404),
    envMapIntensity: t.envIntensity,
    side: THREE.DoubleSide,
  });

  const indicator = new THREE.MeshStandardMaterial({
    name: "indicator",
    color: 0xc2620a,
    metalness: 0,
    roughness: 0.14,
    transparent: true,
    opacity: 0.82,
    emissive: new THREE.Color(0x2a1400),
  });

  const reflector = new THREE.MeshStandardMaterial({
    name: "reflector",
    color: 0xf2f2f0,
    metalness: 0.2,
    roughness: 0.08,
    envMapIntensity: t.envIntensity * 2,
  });

  const mesh = new THREE.MeshStandardMaterial({
    name: "grilleMesh",
    color: 0x3a3e44,
    metalness: 0.6,
    roughness: 0.44,
    envMapIntensity: t.envIntensity * 0.6,
    side: THREE.DoubleSide,
  });

  const wheelWell = new THREE.MeshStandardMaterial({
    name: "wheelWell",
    color: 0x0b0c0d,
    metalness: 0,
    roughness: 0.98,
    envMapIntensity: 0.15,
    side: THREE.BackSide,
  });

  const mirror = new THREE.MeshStandardMaterial({
    name: "mirror",
    color: 0x6e7a82,
    metalness: 1,
    roughness: 0.04,
    envMapIntensity: t.envIntensity * 1.6,
  });

  const shadowCatcher = new THREE.MeshStandardMaterial({
    name: "shadowCatcher",
    color: 0x0c0d10,
    metalness: 0.1,
    roughness: 0.62,
    envMapIntensity: 0.5,
  });

  const ghost = new THREE.MeshBasicMaterial({
    name: "ghost",
    color: 0x4da3ff,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const all = [
    paintMat, glassMat, chrome, brushedAlu, darkTrim, rubber, plastic, tyre,
    leather, carpet, headliner, wood, headlamp, tailLamp, indicator, reflector,
    mesh, wheelWell, mirror, shadowCatcher, ghost,
  ] as THREE.Material[];

  return {
    tier,
    baseEnvIntensity: t.envIntensity,
    paint: paintMat,
    glass: glassMat,
    chrome,
    brushedAlu,
    darkTrim,
    rubber,
    plastic,
    tyre,
    leather,
    carpet,
    headliner,
    wood,
    headlamp,
    tailLamp,
    indicator,
    reflector,
    mesh,
    wheelWell,
    mirror,
    shadowCatcher,
    ghost,
    dispose() {
      for (const m of all) {
        const rec = m as unknown as Record<string, THREE.Texture | undefined>;
        for (const k of ["roughnessMap", "bumpMap", "normalMap", "map"] as const) rec[k]?.dispose();
        m.dispose();
      }
    },
  };
}
