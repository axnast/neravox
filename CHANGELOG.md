# Changelog

All notable changes to Neravox are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Detailed measurements live in
[`docs/RESULTS.md`](docs/RESULTS.md) and the gate documents; this file is the
short human history.

## [Unreleased]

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
