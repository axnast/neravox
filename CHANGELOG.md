# Changelog

All notable changes to Neravox are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Detailed measurements live in
[`docs/RESULTS.md`](docs/RESULTS.md) and the gate documents; this file is the
short human history.

## [Unreleased]

### Changed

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
