# Physical bracket test (G6.5, optional)

**Status: NOT TESTED** as of 2026-12-05. This document is the protocol and the
artifact list; the load test itself requires a printer and a measuring setup that
this environment does not have. G6.5 is registered as optional in
[`gates/milestone-6.md`](gates/milestone-6.md), so "not tested" is a recorded
result, not a skipped gate.

## Artifact

`npm run m6:heldout` writes one binary STL per held-out problem to `bench/stl/`
(they are deterministic for a given commit). The physical test uses the
**L-bracket** (`bench/stl/l-bracket.stl`), the only held-out problem whose real
loading case — clamped long arm, tip load on the short arm — is easy to fixture.

## Manufacturability pre-check (software only, 2026-12-06)

`npm run mesh:manufacture` re-parses the committed STLs and reports the
properties a slicer reacts to. It is slicer-independent and does **not** change
the G6.5 status: no part has been printed or loaded.

| Model | Triangles | Shells | Genus | Bounding box (mm) | Min altitude (mm) | Overhang @ +z | Best axis |
|---|---:|---:|---:|---|---:|---:|---|
| bridge | 11664 | 1 | 0 | 32 x 16 x 8 | 0.01 | 31.36% | -y (5.94%) |
| l-bracket | 26720 | 1 | 1 | 32 x 21 x 16 | 0.15 | 23.43% | -x (6.81%) |
| mounting-plate | 16896 | 1 | 0 | 32 x 32 x 8 | 0.24 | 26.74% | -x (9.07%) |
| torsion-block | 31472 | 1 | 2 | 32 x 16 x 16 | 0.11 | 22.05% | +x (5.82%) |

Reading it:

- **One shell each** — no loose islands; every part is a single watertight body
  (consistent with G5.5/G6.2).
- **Genus 0/1/2** for bridge, L-bracket, mounting plate, torsion block: the
  handles are real through-holes, not topology errors.
- **Overhang** is the triangle area whose outward normal is within 45° of
  straight down. It is a geometric proxy, not support generation: the slicer
  applies its own bridging and support rules. `+z` is one axis, not the
  protocol's print orientation (long arm on the bed, short arm vertical), so the
  per-axis table is a sensitivity diagnostic and the best axis is a lower bound.
- **Min altitude** is the shortest triangle altitude, i.e. a discretization
  bound of the marching-tetrahedra output, **not** a feature size. The bridge's
  `0.01 mm` sliver says the mesh has thin triangles there, not that the part is
  0.01 mm thick.

## Print

- Material: PLA, 0.2 mm layers, 4 perimeters, 50% gyroid infill.
- Orientation: long arm flat on the bed, short arm vertical (no supports inside
  the design region).
- Print **two** copies: one to test, one spare. Record the slicer, nozzle and
  measured mass of each.

## Equal-mass baseline

The comparison is stiffness at equal mass, not at equal shape.

1. Weigh the optimized part; call it `m`.
2. Print a solid rectangular bar of the same material with cross-section
   `A = V / L`, where `V = m / rho` and `L` is the same span between the fixture
   and the load point. The bar spans the same supports and is loaded at the same
   point.
3. Confirm the baseline mass is within 2% of `m`; otherwise re-cut the bar.

## Measurement

- Fixture: clamp the `i=0` end of the long arm over its full 32 mm width.
- Load: a hanging mass at the short-arm tip, applied at the same point as the
  numerical load. Use at least three masses (e.g. 0.5, 1.0, 2.0 kg) plus zero.
- Measure tip deflection with a dial indicator (0.01 mm) or a caliper against a
  rigid reference. Take three readings per load and report the mean.
- Record: mass, load, deflection, date, printer, material, slicer settings.

## Acceptance

There is no numeric threshold: G6.5 asks for a measured comparison, not a pass
number. Report:

| Part | Mass (g) | Load (N) | Deflection (mm) | Stiffness (N/mm) |
|---|---|---|---|---|
| optimized L-bracket | _not tested_ | — | — | — |
| equal-mass bar | _not tested_ | — | — | — |

If the optimized part is softer than the equal-mass bar, say so; that is a real
result about the model's assumptions (e.g. the 0.5 iso-surface removes material
at the projected volume). Do not retune the held-out run to chase the print.

## Why this does not block M6

The gate is optional by registration, the numerical and topological gates are
what the release claims, and the artifacts needed for a later test are produced
and committed. A future run should append its numbers here and change the status
line; the held-out solver run itself must not be repeated or tuned.
