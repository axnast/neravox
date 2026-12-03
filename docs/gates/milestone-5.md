# Milestone 5 gates: features and the app

**Status: REGISTERED** 2026-12-03, before any milestone-5 feature code exists.

M4 closed with the PCG-MG preconditioner working but the standalone high-contrast
V-cycle still failing G4.2 (ρ ≈ 0.87; see `milestone-4.md`). M5 is not allowed to
depend on that gap: the app runs the M3 GPU Jacobi-PCG path, and MG may be enabled
where it wins, but no M5 gate requires multigrid.

Milestone 5 is the feature milestone: projection, passive regions, multiple load
cases, symmetry, the in-browser UI, marching cubes and STL. Each gate below is
measured, not asserted, and every number is recorded with the same
`{gitSha, device, adapterInfo, limits, date}` envelope used since M2.

## Gates

| Gate | Metric | Pass threshold |
|------|--------|----------------|
| G5.1 | Heaviside projection with β-continuation on the 3D cantilever | grayness ≤ 0.02, volume error ≤ 1e-3, compliance within 5% of the unprojected run |
| G5.2 | Passive regions (prescribed solid and void) | max density deviation from the prescription ≤ 1e-9, volume error ≤ 1e-6, solver converges |
| G5.3 | Three-load cantilever | worst-case compliance ≤ the best single-load design's worst-case compliance (1.01 tolerance) |
| G5.4 | Symmetry plane on a symmetric problem | mirror asymmetry ≤ 1e-9, compliance within 1% of the unconstrained run |
| G5.5 | Marching-cubes STL | 0 boundary edges, 0 non-manifold edges, positive signed volume, enclosed volume within 1% of Σρ̃·h³, re-parsed file passes the same checks |
| G5.6 | End-to-end app in headless Chromium | solves a 32×16×16 cantilever on GPU and downloads an STL that passes G5.5; zero post-load network requests; CPU fallback shown when WebGPU is absent |

## Definitions

- **Grayness** is the fraction of elements with `0.1 < ρ̃ < 0.9` after
  projection. It is computed on the filtered, projected field the solver
  actually uses.
- **β-continuation** runs β = 1, 2, 4, 8, 16, 32 with a fixed number of design
  iterations per β (registered in the implementation, not tuned per result), then
  reports the final design. `η = 0.5` unless a gate says otherwise.
  *Registered 2026-12-03, before the G5.1 measurement:* 12 design iterations per β
  (72 total), volume-enforced on the projected field to 1e-4 relative, a move
  limit of `min(0.2, 1/β)` because the projection's transition band is ≈ 2/β wide
  in the filtered density and a larger move can flip an element between void and
  solid in one step, and a 0.5 relaxation on the OC step for the same reason.
  These are dev-set tuning parameters; the gate threshold is unchanged.
- **Volume error** is `|Σρ̃/N − volfrac|`, with `volfrac = 0.3` on every M5 test.
- **Worst-case compliance** of a design over three loads is `max_j c_j`;
  single-load designs are optimized against one `j` and evaluated against all
  three.
- **Enclosed volume** is the divergence-theorem volume
  `(1/6) Σ (a × b) · c` over triangles. Σρ̃·h³ uses the same field the surface
  was extracted from.
- **Post-load network requests** exclude the initial document, JS, WASM and
  WebGPU shader fetches; they include everything after the first frame and every
  request with a `Range` header.

## Held-out set

The held-out problems registered in `milestone-1.md` (bridge, L-bracket, torsion
block, mounting plate) are **not** run in M5. Feature code is developed and tuned
on the dev set only (2D MBB, 2D/3D cantilever). Running a held-out problem before
M6 invalidates the M6 evaluation.

## Method

1. Projection and the filter live in shared code (`src/sim/`), not in the UI.
   Both the CPU and GPU paths call the same continuation schedule.
2. Passive regions are a mask applied after projection and before the volume
   constraint; the OC update must clamp masked elements exactly.
3. Multiple load cases share one stiffness matrix per design iteration; only the
   right-hand sides differ. The objective is the sum of compliances, reported
   per load.
4. Symmetry is enforced by mirroring the design variables before filtering, not by
   adding constraints to the solve.
5. Marching cubes runs on the density field, not on a per-element surface; the
   isovalue is reported with the mesh.
6. The UI is the thinnest layer that meets G5.6. It may not own solver logic, and
   it may not add a second copy of any numerical routine.

## Deliverables

- `src/sim/heaviside.ts`, `src/sim/passive.ts`, `src/sim/loadcases.ts`,
  `src/sim/symmetry.ts`
- `src/export/marchingCubes.ts`, `src/export/stl.ts`, `scripts/mesh-check.mjs`
  extended with the G5.5 invariants
- `src/ui/app.ts` and the Three.js scene, replacing the M0 landing page
- `tests/unit/features/*.test.ts`, `tests/e2e/app.mjs`
- `docs/RESULTS.md` M5 table

## Amendments

- (none yet)

## Abandon criterion (pre-registered)

If G5.5 (watertight STL) cannot be met at 32³ with marching cubes after three
focused days, ship the voxel-surface exporter instead, record the negative result,
and keep G5.5 as a documented limitation. Do not ship a mesh that fails the
boundary-edge check silently.
