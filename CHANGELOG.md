# Changelog

All notable changes to Neravox are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Detailed measurements live in
[`docs/RESULTS.md`](docs/RESULTS.md) and the gate documents; this file is the
short human history.

## [Unreleased]

### Fixed

- **V-cycle symmetry was a probe artefact; `apply` restores fixed identity rows
  (item 4).** The 0.2.0 limitation (~1% Euclidean / ~5% A-inner asymmetry at 8³)
  came from probing `<M u, v>` with vectors that were non-zero on fixed DOFs,
  where `K` is the identity but the smoother damps; fixed entries also leaked
  into the free block. PCG residuals are zero on fixed DOFs, so shipped solves
  were unaffected. `MultigridHierarchy.apply` now zeroes fixed entries before
  the cycle and writes `out[d] = r[d]` on fixed `d` after it. Measured on the
  fixed tree: free-block matrix symmetry `|M−Mᵀ|/max|M|` 7e-16 at 4³ and 8e-17
  at 8³ (uniform and noisy density), full-space Euclidean symmetry 4.6e-15 at
  8³, `<x, Mx> > 0` on the free block. New
  `tests/unit/multigrid/symmetry.test.ts` (4 tests). The `LIMITATIONS.md` row
  is closed with a dated amendment in `gates/milestone-4.md`; no threshold
  changed.

### Added

- **Problem selector (item 14).** `src/ui/problems.ts` is a registry of the five
  problems (cantilever, bridge, L-bracket, torsion block, mounting plate) with
  each one's registered gate grid, a quick grid, its default volume target, a
  note describing supports and load, and — for the L-bracket — the void-quadrant
  mask the problem definition requires. `app.ts` builds the problem selector and
  grid list from the registry instead of importing `cantilever3D`; picking a
  problem rebuilds the grids, resets the volume target, and disables the passive
  preset selector when the problem carries its own mask. The CPU fallback picks
  the smallest registered grid (`quickGridIndex`), not "the last one". The
  cantilever stays the default and the e2e gate case.
- **Shareable links (item 21).** `src/ui/permalink.ts` encodes the inputs as
  `?problem=&grid=&iters=&volfrac=&proj=&passive=&sym=` and decodes them
  forgivingly (unknown problem, unregistered grid, bad number or unknown preset
  is dropped rather than failing to boot; values clamp to the inputs' limits).
  The app applies the query at mount, rewrites the address bar after each run
  so the link always matches the design on screen, and leaves `?nogpu` alone.
  Ten tests cover round-trip, clamping, and garbage.
- **STL export units (item 20).** The optimizer is unitless (`h = 1`); the
  viewer now has a voxel-size field and a millimetre / centimetre / inch
  selector. The scale is applied at STL export (`toBinaryStl` gained an
  optional `scale`), the file name carries it (`…-1mm.stl`), and the download
  log event records `unit` and `voxelMm`. The stored mesh stays in voxel units,
  so re-downloading with a different unit re-scales the same geometry.
  `tests/unit/export/mesh.test.ts` checks the volume scales with the cube of
  the length scale and the topology is unchanged.
- **Passive-region presets and symmetry planes (item 15).** `src/sim/presets.ts`
  adds four grid-derived presets — none, solid clamp layer (`x = 0`), solid clamp
  + base (`z = 0`), and solid clamp with a clear tip (`x = L` void) — and the UI
  exposes them with a live note stating the exact forced solid/void fractions
  against the current volume budget. The preset is validated with
  `checkPassiveVolume` before a run starts (a layer is a larger fraction of a
  small grid), and the same mask is passed to both the GPU and CPU paths. No
  paint editor; presets are pure functions of the grid. Symmetry axis checkboxes
  (x/y/z) wire the existing reduced-variable symmetry into both paths; the run
  log records which planes were active. Tests in
  `tests/unit/features/presets.test.ts` cover the masks, fractions, feasibility,
  and that a forced-solid layer survives a real `optimize3d` run.
- **Viewer accessibility (item 23).** The design canvas is focusable with
  `role="img"` and an aria description; arrow keys orbit, `+`/`-` zoom, Home
  resets; `:focus-visible` matches the input outline; `prefers-reduced-motion`
  draws synchronously instead of coalescing through rAF; the hint text names
  the keys.

## [0.2.0] — 2026-12-30

Correctness debt: the app no longer leaks GPU resources per design iteration,
can be cancelled, reports the residual of the design it actually returns, and
its version comes from one place. No new features.

### Fixed

- **GPU lifecycle (A1).** `GpuPcg` was constructed inside the design loop, so a
  72-iteration run allocated 72 solvers' buffers, pipelines and uniform
  parameters and destroyed none of them. `GpuOperator` and `GpuPcg` now expose
  `destroy()`; the solver is created once per run and destroyed in a `finally`,
  and the app destroys the operator it owns. A fake-device test asserts every
  buffer is destroyed and that a reused solver allocates nothing new.
- **Reported residual was not the residual of the returned `x` (A2/A4).** The
  true-residual replacement inside a PCG chunk was followed by one more
  iteration, so the scalar the loop tested belonged to a different recurrence.
  `solve` now recomputes the true residual at the returned `x` (one operator
  apply and one dot). The 0.228 figure in the committed browser record is a
  pre-fix number and is documented as such in `docs/RESULTS.md`; the known f32
  CG limitation itself is unchanged.
- **Multigrid Chebyshev estimates recomputed every iteration (C1).** The
  60-step power iteration per level ran on every `setDensity`. The weights are
  now reused until the density at that level moves by more than `1e-2`; a real
  redistribution still re-estimates. New unit test covers reuse and refresh.
- **Capacity model only counted bytes (A5).** The probe now models the
  storage-buffer slot budget (`maxStorageBuffersPerShaderStage`, six fields in
  the busiest stage) alongside the per-binding byte limit and reports which one
  binds. On the recorded RDNA-2 limits (8 slots, 2 GiB) the byte limit still
  binds; the UI says so instead of implying a fixed number of fields.
- **Deploy was not gated on CI (A6).** `deploy.yml` now triggers on CI
  completion and refuses to publish unless CI succeeded; a manual dispatch is
  still allowed. The workflow checks out the exact commit CI passed on.
- **`MILESTONE` was a second version number (B5).** Removed. The version is
  injected from `package.json` by Vite, shown as `v0.2.0` in the hero pill and
  the footer, and a test keeps the Node fallback in step with `package.json`.

### Added

- **Cancellation (B1).** `optimize3d`, `optimizeGpu` and `pcg` accept an
  `AbortSignal`; the app shows a Cancel button that stops a run at the next
  design iteration (or PCG chunk on the GPU) and reports "cancelled". Tests
  cover abort-after-N, already-aborted and no-abort runs.
- **Value gates in `bench:check` (A3).** Beyond the schema, a record now fails
  the check if `worstResidual` exceeds 0.5 (the G5.6 ceiling), a
  `volumeFraction` misses its `targetVolumeFraction` by more than 1e-4, a
  `volumeFraction` is outside `(0, 1)`, or a `rho` exceeds the smoother gate.
  Thresholds live in `VALUE_GATES` in `scripts/bench-report.mjs`.
- **Reduced-variable symmetry (B3, D6).** `symmetry.ts` now builds an orbit map
  (`buildSymmetryMap`, `expandSymmetry`, `collapseSymmetry`); `ocUpdate` runs
  the bisection on one value per mirror orbit, collapses sensitivities by
  summing mirrored entries, and expands before filtering. This is the D6 design
  the docs already claimed. Symmetry now holds to machine precision rather
  than bit-identically (one existing assertion relaxed from `=== 0` to
  `< 1e-15`, with the reason recorded).

### Changed

- Version 0.2.0. `CHANGELOG.md` keeps the `[Unreleased]` section at the top.

- Fixed the Chebyshev smoother's spectral estimate: 60 power iterations with a
  5% margin instead of 20 with none. Power iteration converges from below and
  the old estimate was 12% low at 64³, so the polynomial amplified the modes
  above its interval - the standalone V-cycle diverged at 3.14/cycle there.
  Re-measured: **G4.1 passes at 128³ (ρ=0.1558, was 0.6155)** and 32³ (0.1534);
  64³ probe 3.14 → 0.155; G4.2 0.4571/0.2446; G4.3 pair 16→17 (growth 1.0625);
  G4.4 `solRel=1.528e-7`. No gate threshold changed. This supersedes the G4.1
  conclusions in the entries below.
- Recorded **G4.5 (GPU multigrid hierarchy) as deferred** by dated amendment:
  the app ships GPU Jacobi-PCG and the CPU hierarchy is the validated
  deliverable. No wall-time or storage number is claimed.
- Added a slicer-independent manufacturability pre-check for the held-out STLs
  (`npm run mesh:manufacture`, `src/export/manufacturability.ts`): shells,
  genus, bounds, shortest triangle altitude and 45° overhang area per build axis.
  Reported in `docs/PHYSICAL.md`; it does not change G6.5's "not tested" status.
- Closed **G1.2**: the hash-verified pinned listing, run unmodified under GNU
  Octave 11.3.0, reproduces the golden trajectory to `2.2e-7` at every printed
  iteration - final MBB compliance `233.7146` vs `233.714573` (`ft=2`) and
  `216.8137` vs `216.813663` (`ft=1`), far inside the 2% gate. Octave
  transcripts are committed under `reference/octave/`; the listing itself is
  not committed.
- Completed the paired 32³/128³ multigrid gate run on `365e3a0`. **G4.3 passes**
  (15→16 PCG-MG iterations, growth 1.0667, both converged to ~5e-7) and **G4.4
  passes** (15 vs 971 iterations, `solRel=2.945e-7`). **G4.1 passes at 32³**
  (`ρ=0.1512`) but measures **`ρ=0.6155` at 128³**, so G4.1 is **not met at
  128³**; the standalone V-cycle is not h-independent at 7 levels. Raw record:
  `bench/mg/2026-12-06T08-04-42Z-365e3a0.json`.
- Fixed full-weighting restriction at coarse fixed nodes: the restricted RHS and
  coarse solution are now masked, so a cycle cannot inject a nonzero correction
  on the Dirichlet face. Also fixed the coarse fixed-mask mapping for levels ≥ 2.
  Confirmed at 64³ (`maxFixed` 1.7e-6 → 0); the convergence ratio is unchanged,
  so this is a correctness fix, not a gate change.
- **Superseded 2026-12-06:** recorded a pre-existing limitation: the standalone V-cycle diverges at 64³
  (`ρ≈3.14`, random-RHS reproducible, 6 levels). The PCG-MG deliverable is
  unaffected (`G4.3`/`G4.4` pass), but no symmetric/PD preconditioner or
  mesh-independent standalone cycle is claimed.
- `mg-bench` now marks only **tracked** modifications as `dirty`; untracked
  benchmark outputs no longer invalidate provenance.
- Removed the claim that the V-cycle is a symmetric preconditioner: the
  attempted A-inner-product test did not pass at the tested tolerance, so the
  PCG-MG evidence is documented as empirical (`G4.3`/`G4.4`).

## [0.1.0] — 2026-12-05

First shipped version: a browser-native 3D topology-optimization app.

### Added

- 2D CPU reference SIMP matched against the published 88-line implementation
  (milestone 1).
- 3D matrix-free hex8 solver with Jacobi-PCG and a dense/beam/mesh-refinement
  validation set (milestone 2).
- WebGPU element operator and device-side PCG, with CPU parity and a measured
  speedup (milestone 3).
- Geometric multigrid preconditioner with Chebyshev smoothing; G4.2 passed at
  measured grids; 128³ scaling remains open (G4.3); no GPU hierarchy (G4.5).
  (milestone 4).
- Heaviside projection with β-continuation, passive regions, multiple load
  cases, symmetry planes, the in-browser UI, marching-tetrahedra STL export and
  watertightness checks (milestone 5).
- Four held-out problems (bridge, L-bracket, torsion block, mounting plate),
  evaluated once with the shipped pipeline and no tuning; benchmark report
  generated from committed records; static GitHub Pages deployment (milestone 6).
- ESLint + Prettier, `npm audit` in CI, Dependabot, structured client-side event
  logging, this changelog and `CONTRIBUTING.md`.
- Commercial-licensing contact on the app and in `COMMERCIAL.md`.

### Changed

- License changed from MIT to **PolyForm Noncommercial 1.0.0**; commercial use
  now requires a separate written license. Copies obtained under MIT keep the
  rights that license granted (relicensing is not retroactive).
- Development toolchain updated to Vite 8 and Vitest 5, clearing all
  `npm audit` findings.

### Known limitations

- The design-change criterion (`change ≤ 0.01`) is not reached inside the
  shipped 72-iteration budget; linear solves do converge.
- G6.5 (physical print and load test) is not tested — no printer; STLs and the
  protocol are in `bench/stl/` and `docs/PHYSICAL.md`.
- 128³ multigrid scaling and the GPU hierarchy remain open (G4.3, G4.5), as do
  the published-compliance and second-GPU checks (G1.2, G3.5).
