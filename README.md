# Range Rover Classic — product-view benchmark

A parametric Range Rover Classic, built in the browser from published
measurements, together with a **pass/fail benchmark** that checks whether any 3D
model is the right size, still looks the way it did, and is affordable to ship.

Everything is local. There is no model file to download, no HDR to fetch, no
texture CDN, and no account to create. The vehicle is generated from a spec
sheet; the studio lighting is generated at runtime; the benchmark drives a
headless browser and prints a verdict.

```bash
npm install
npm run dev          # product view at http://localhost:5173
npm run verify       # typecheck + unit tests + build + benchmark gate
```

---

## What this is for

The brief was a product view of a 3D model, from every angle, at the highest
fidelity, with the measurement and the performance gate to prove it. That
splits into three deliverables, and they are separable on purpose:

1. **A vehicle** — exterior and interior, parametric, dimensionally traceable to
   published figures. `src/model/`
2. **A product view** — canonical framings, orbit, cutaway, dimension overlay,
   paint and quality selectors. `src/views.ts`, `src/viewer.ts`
3. **A benchmark** — a headless gate that answers *is it the right size*, *does
   it still look right*, *can it be shipped*. `bench/`

Point 3 is the part that transfers. When a new model lands, you replace the
geometry and the spec sheet; the view list, the capture, the diff and the cost
budgets all keep working.

---

## The spec sheet is the source of truth

`src/specs/range-rover-classic.ts` holds every dimension, in metres, with its
provenance and the sources it came from. Nothing in `src/model/` hard-codes a
number that is not in that file.

Where the sources disagree, the disagreement is kept rather than resolved:

| Quantity | Canonical | Range across sources | Provenance |
|---|---|---|---|
| Overall length | 4 478 mm | 4 445 – 4 478 | published |
| Body width (excl. mirrors) | 1 813 mm | 1 781 – 1 832 | published |
| Overall height | 1 792 mm | 1 781 – 1 801 | published |
| Wheelbase (SWB) | 2 540 mm | — | published |
| Front / rear track | 1 486 mm | — | published |
| Ground clearance | 206 mm | 190 – 208 | published |
| Approach / departure angle | 30° | 30 – 33° | published |
| Breakover angle | 29° | 29 – 30° | published |
| Tyre | 205R16 | — | published |
| Tyre rolling diameter | 816 mm | 800 – 820 | **derived** |
| Front / rear overhang | 900 / 1 038 mm | — | **derived** |

Derived values are marked `*` everywhere they appear, in the UI and in the
benchmark report. The tolerance the gate applies is the cross-source spread plus
a small build tolerance, so a model that lands anywhere inside the published
range passes and one that lands outside fails with the disputed figure named.

Derived values are also checked against each other. `assertSpecClosure` and
`assertBodyProportions` throw if `frontOverhang + wheelbase + rearOverhang` stops
equalling the published length, or if the roof rises above the published height,
or if the wheel arch stops clearing the tyre. Proportions that are subtly and
invisibly wrong are exactly the failure a fidelity benchmark exists to catch, so
they fail loudly at build time instead.

Sources: [Wikipedia](https://en.wikipedia.org/wiki/Range_Rover_Classic),
[Allison's](https://www.allisons.org/ll/4/LandRover/Range-Rover/),
[East Coast Rover](https://eastcoastrover.com/INFORangeRover.html).

---

## How the body is built

The body is one loft, the way a car body is built in CAD.

- **Control stations.** 25 stations along the length, each carrying 13 semantic
  shape parameters (`src/model/body-section.ts`). They are authored in metres
  against the spec sheet: the bonnet sits at 1 205 mm because the Classic is a
  high-waisted vehicle whose wings stand proud of it.
- **Monotone interpolation.** Stations are resampled through a Fritsch–Carlson
  monotone cubic, not a Catmull-Rom. Catmull-Rom overshoots between close
  stations, and an overshoot in a half-width reads as a dent in the flank.
- **One ring topology.** Every cross-section has 30 points in the same order
  with the same index meaning, which is the only reason they can be stitched
  into quads. The ring is the anatomy of one side of the car, from the centre
  of the floor up and over to the centre of the roof.
- **Real apertures.** The window openings are holes, not decals. Faces are
  classified by position in the loft, glazing is pulled 14 mm inboard to form a
  recess, and the paint mesh simply does not contain them — which is why the
  cabin is visible through the glass.
- **Real arches.** The rocker edge itself rises over each axle along a
  half-ellipse, so the body surface genuinely recedes over the wheel. The arch
  crown is the tyre's *top* plus a fixed service gap, which is how the factory
  set it.
- **Surface queries.** Headlamps, grille, badge, mirrors, handles, wipers and
  door shut lines all ask `BodySurface` where the body is at their own height and
  lateral offset. Change a control station and the detail follows.

The interior (`src/model/interior.ts`) is a full cabin: two front buckets, a
three-place rear bench, dash with instrument binnacle and wood veneer, centre
console with gear lever and handbrake, four door cards with armrests and pulls,
headliner, sills, pillars, visors, pedals and loadspace. Handedness is a
parameter, because Range Rovers were built both ways.

---

## The product view

`src/views.ts` is free of three.js and of the DOM, and both the interactive page
and the benchmark import it. That is deliberate: the harness does not re-derive
its own idea of where the camera goes, so a reference image is a picture of the
shipping render path rather than of a special build.

Framing is solved from the subject's bounding sphere, not tuned by hand. Given a
field of view and a subject radius, the distance at which the subject exactly
fills the frame is `r / sin(fov / 2)`, so a view is fully described by where it
looks from and what it looks at — and it stays correct when the model is replaced
by a differently-proportioned one.

29 canonical views:

| Group | Views |
|---|---|
| Elevations | front, rear, left, right, plan |
| Three-quarter | hero, hero low, 3/4 rear, 3/4 rear low |
| Details | front arch, rear arch, grille and headlamps, tailgate and spare |
| Interior | cabin, dash (LHD), dash (RHD), loadspace |
| Turntable | 12 evenly spaced azimuths |

The interior views carry explicit camera poses. They cannot be orbits around a
subject: the dash is only visible from inside the cabin, and orbiting a bounding
sphere around it necessarily puts the camera outside the glass looking at the
bonnet.

The URL holds the view state, so any framing in the product view is a link.

---

## The benchmark

```bash
npm run bench                                  # the gate
npm run bench:update                           # (re)record reference images
node bench/run.mjs --tier=balanced             # one tier
node bench/run.mjs --views=hero,left,rear      # a subset
node bench/run.mjs --json                      # machine-readable report
node bench/run.mjs --url=http://host:5173/     # against a running server
```

Exits 0 when every enabled section passes, 1 otherwise. Drops into CI as-is.

### DIMENSION — is the model the right size?

Twelve rows, measured off the assembled scene graph and compared against the
spec sheet. Deliberately *not* re-derived from the numbers that built the model:
re-deriving would only prove the spec sheet is self-consistent. If a control
station is mistyped, the geometry builds successfully and looks plausible, and
only measuring what came out catches it.

The rows split by what each quantity is actually measured from:

- **Length, width, height, ground clearance** — the painted shell, because the
  published figures are the body's extremities. Width explicitly excludes
  mirrors; the tailgate spare is reported separately as informational, because
  the published length does not cover it.
- **Wheelbase, track** — the wheel transforms, because that is where the axles
  are.
- **Overhangs** — measured, then cross-checked against the datums the spec
  module derived by a different route. These catch a spec sheet and a geometry
  that are each internally consistent but mutually inconsistent.

### VISUAL — does it still look the way it did?

Each canonical view is captured and pixel-diffed against a stored reference.
Channels are compared individually rather than as an RGB distance: a one-channel
shift confined to a specular highlight is a real change, while a uniform one-step
shift on all three is usually a colour-space artefact.

The instrument panel is hidden for capture. A reference image containing the HUD
is a picture of the UI, and diffing it measures the wrong thing.

**Image diffing is only meaningful against a reference captured on the same
rendering backend.** A software rasteriser and a discrete GPU produce different
images from identical geometry. So the renderer identity is recorded with the
reference and compared; a mismatch downgrades the section to *skipped*, with the
reason printed, rather than failing it. Set `VISUAL.strictRenderer` to change
that.

The comparison runs **inside the page** and returns a summary. At 1280×800 a
sample is four million numbers; serialising that over the CDP bridge costs tens
of megabytes per view, and a full run transfers enough to exhaust the browser
process.

### COST — is it affordable to ship?

| Metric | Gate | Why |
|---|---|---|
| Draw calls | ≤ 420 | property of the model; comparable between machines |
| Triangles | ≤ 400 000 | same |
| Textures / geometries | ≤ 64 / 320 | same |
| Model build | ≤ 2 500 ms | pure CPU, one budget |
| First frame | per renderer class | dominated by shader compilation |
| Frame rate | per renderer class, **not gated on software** | see below |
| Runtime errors | 0 | — |

Draw calls, triangles and texture counts are properties of the model. Frame rate
is a property of the machine, and a software rasteriser's frame rate measures the
CPU rather than the scene: it is two to three orders of magnitude below any GPU
and responds to core count as much as to scene complexity. Gating on it would
mean either a floor so low it catches nothing, or one that fails on a busy build
agent for reasons that have nothing to do with the asset. The number is measured
and reported — it is a useful smoke test that the renderer is not wedged — but it
does not fail the build. `COST.requireFpsOnSoftware` overrides that.

### Thresholds live in one file

`bench/config.mjs` holds the budgets, not the harness. "What we agreed to hold
the model to" is a reviewable file rather than a set of literals in a test
runner.

---

## The gate found real problems

The benchmark is not decorative. Running it during the build produced these:

- **471 draw calls for 187 000 triangles** — about 1 100 triangles per call,
  the signature of a model authored as hundreds of small objects. The cabin is
  batched per material and each wheel merged down to three meshes: **471 → 187**
  calls, 23 → 13 shader programs.
- **Every dimension measured wrong** — the first run reported 19 641 mm of
  length. `RIM_DIAMETER` was stored as `16` in a sheet whose unit is metres, so
  every wheel was 16 m across.
- **An arch that never opened** — the crown was derived from the tyre's *radius*
  instead of its top, putting the opening at 608 mm on an 816 mm tyre, entirely
  inside the wheel.
- **A brown bonnet on a green car** — the shell decided winding from the sign of
  the normal's X component, which inverts every face whose normal points up or
  down. Smooth shading then made it worse, because it recomputes normals from
  the winding; the attribute and the winding had been opposites all along.
- **A black crate on the nose** — `BodySurface.frontX` walked sections forward
  from the middle of the car, so the grille and headlamps were placed inside the
  bodywork. They now sit on the nose.
- **A studio with no ceiling** — the IBL room box extended to y = 11 and the
  overhead softbox sat at y = 11.5, so the main light lit the *outside* of the
  room. Upper surfaces had no top light and shaded from the floor bounce.

Each has a regression test. See `src/model/assembly.test.ts` and
`src/model/surface.test.ts`.

---

## Using it on a new model

The brief was "when new models are released we can see and actually test the
benchmark". The harness is model-agnostic; three things have to line up.

**1. Give the spec sheet the same shape.** One module exporting a `Quantity` per
dimension — canonical value, source range, provenance, sources — plus a
`toleranceFor(key)`. That is the only contract the harness depends on.

**2. Make the model measurable.** `measureVehicle` in `src/measure.ts` walks the
scene graph. It needs named objects:

| Needed for | Name it |
|---|---|
| painted body shell | `body-shell` |
| glazing | `body-glass` |
| front axle wheels | `wheel-f*` |
| rear axle wheels | `wheel-r*` |

Everything else is free. A hand-modelled glTF works: import it, name those four
things, and the dimension and cost sections work unchanged. For a parametric
model, `body-section.ts` is the pattern — control stations, monotone resampling,
a fixed ring, a surface query, and the arch modulation.

**3. Keep the view list.** Extend `VIEWS` with the new model's detail shots.
Framing is solved, not tuned, so a new view needs only an azimuth, an elevation,
a field of view and a subject.

Then:

```bash
npm run bench:update     # record references on the machine that will be the gate
npm run bench            # and from then on, any change that moves a pixel fails
```

Record references on the same renderer you will gate on. If CI runs on a software
rasteriser and you recorded on a GPU, the visual section skips itself and tells
you why — which is correct, but it is not testing anything.

---

## Layout

```
src/
  specs/range-rover-classic.ts   the spec sheet: every dimension, with sources
  geom/
    loft.ts                      monotone spline, station loft, shell splitting
    shapes.ts                    primitives, with attribute-normalising merge
    batch.ts                     per-material part batching
  model/
    body-section.ts              ring topology, control stations, apertures
    surface.ts                   queries against the built shell
    exterior.ts                  body, wheels, lamps, grille, trim, underbody
    interior.ts                  seats, dash, console, trim, loadspace
  materials.ts                   PBR library and the three quality tiers
  studio.ts                      lighting rig, runtime IBL, floor
  views.ts                       canonical shots and framing maths
  measure.ts                     measurement report and dimension overlay
  viewer.ts                      renderer, camera, controls, loop, bench surface
  main.ts                        DOM shell, URL state, window.__bench
bench/
  config.mjs                     all thresholds
  run.mjs                        the gate
  reference/                     recorded reference images + manifest
  output/                        per-run captures and report.json
tools/
  shots.mjs                      contact sheet, for looking at the model
  live-check.mjs                 smoke test of the interactive controls
```

## Scripts

| Script | Does |
|---|---|
| `npm run dev` | product view with orbit, cutaway, dimensions, turntable |
| `npm run typecheck` | `tsc --noEmit` under strict mode |
| `npm run test` | unit tests — spec closure, loft invariants, shell winding, surface queries |
| `npm run build` | typecheck, then bundle |
| `npm run bench` | the gate |
| `npm run bench:update` | record reference images |
| `npm run shots` | contact sheet of the canonical views, for looking at the model |
| `npm run smoke` | drive the interactive shell's controls and assert on state |
| `npm run verify` | all of the above, in order |

`npm run shots` and `npm run smoke` need a server up (`npm run preview`);
`npm run bench` starts its own.

## Quality tiers

`draft` / `balanced` / `reference` is a real fidelity axis, not a label, and the
benchmark sweeps it. The levers are transmissive materials (and the resolution
the transmission pass runs at — the single most expensive thing in the frame),
shadow map size, anisotropic filtering, and IBL intensity. The geometry is
identical across tiers, which is the point: the tier axis must not change the
model, and the dimension section is checked once against all of it.
