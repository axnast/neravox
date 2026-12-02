# Neravox

**Browser-native topology optimization.** Define a design space, supports and loads;
Neravox searches for the stiffest layout of material that fits a volume budget, then
hands you an STL. SIMP, matrix-free, running on WebGPU in a single tab. No install,
no server, nothing uploaded.

[![CI](https://github.com/axnast/neravox/actions/workflows/ci.yml/badge.svg)](https://github.com/axnast/neravox/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Live:** <https://axnast.github.io/neravox/>

> **Status: milestone 3 of 6.** The 2D reference matches an independent Python
> port to ~1e-11; the 3D matrix-free PCG matches a dense reference, beam theory
> and mesh refinement; the WebGPU operator and device-side PCG match the CPU
> and run ~37× faster at 64³. Two gates are open: M1's published compliance
> (the paper prints none) and M3's second-GPU check (this machine exposes one).
> See [docs/RESULTS.md](docs/RESULTS.md), [docs/ROADMAP.md](docs/ROADMAP.md),
> [docs/gates](docs/gates).

## What it will do

```
design space + supports + loads + volume budget
              │
              ▼
     ┌─────────────────┐
     │   SIMP loop     │   ← matrix-free hex8 K·u on the GPU
     │  filter → project│
     │  → OC update    │   ← PCG, multigrid preconditioned
     └────────┬────────┘
              ▼
        density field
              │
              ▼
   marching cubes → STL
```

A brace that looks like bone, designed in a browser tab.

## Quick start

```bash
npm install
npm run dev        # open the printed URL in Chrome or Edge
```

The page probes your adapter and reports the buffer limits that bound a solve on this
machine. Download that report as JSON — it is what every benchmark record is stamped
with.

```bash
npm test           # unit tests + golden trajectories + chaos probe
npm run test:golden
npm run golden     # regenerate golden JSON from the Python reference
npm run typecheck
npm run build
npm run solve:2d -- --problem mbb --plot
npm run solve:3d -- --nx 16 --ny 8 --nz 8 --iterations 20
npm run verify:m2  # mesh-independence check (~2 min)
npm run bench      # regenerate docs/BENCHMARKS.md from bench/results/
npm run probe      # headless device capture (needs Chrome/Edge, best-effort)
```

## Requirements

- **Runtime:** a WebGPU browser — Chrome or Edge 113+, or Safari 26+. Firefox is
  behind a flag. Without WebGPU the page loads, explains why it cannot run, and
  reports what the probe saw.
- **Dev:** Node 20+. `npm run probe` needs Node 22+ (global `WebSocket`).

## Status

| # | Milestone | State |
|---|-----------|-------|
| 0 | Scaffold, device probe, CI, Pages | **done** — [live](https://axnast.github.io/neravox/) |
| 1 | 2D CPU reference SIMP, matched to a literal port | **done** except G1.2 (no published compliance) |
| 2 | 3D CPU, matrix-free, Jacobi-PCG | **done** |
| 3 | WebGPU K·u and PCG, parity with CPU | **done** except G3.5 (second GPU) |
| 4 | Geometric multigrid, 1M elements | **in progress** — G4.1 pass (ρ=0.151 at 32³), G4.2 fail (high contrast); G4.3/G4.4 pending sign-off |
| 5 | Heaviside, passive regions, multi-load, symmetry, UI | planned |
| 6 | Public app, docs, benchmark report | planned |

Each milestone has pass/fail gates written down **before** the code they judge.
See [docs/gates](docs/gates) and [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## How it works

Short version; the normative description is [docs/METHOD.md](docs/METHOD.md).

- **Voxel hex8, matrix-free.** One 24×24 element stiffness matrix, reused
  everywhere. The global stiffness matrix is never assembled — `K·u` is computed
  element by element, which is what makes a million elements fit in GPU memory.
- **PCG with geometric multigrid.** Jacobi first for correctness, then a V-cycle
  preconditioner. Mesh-independent iteration counts are the difference between a
  demo and a tool.
- **SIMP + optimality criteria** with a density filter and Heaviside projection
  under continuation.
- **Precision is the main risk.** No `f64` in WebGPU, and topology optimization has
  an enormous stiffness contrast. The escalation plan is in METHOD §7 rather than
  discovered half-way through.
- **STL out.** Marching cubes at 0.5 on a node-averaged field, light Taubin
  smoothing, watertightness check, binary STL.

## Repository layout

```
src/core/     grid, mesh, element matrices, fields
src/fem/      matrix-free operators, CPU kernels, problem definitions
src/sim/      filter, projection, optimality criteria, driver
src/solver/   PCG, Jacobi, multigrid, dense reference solve
src/gpu/      device probe, WebGPU operators, WGSL pipelines
src/io/       marching cubes, STL, project files
src/ui/       Three.js scene and panels
reference/    literal 2D reference port and golden trajectories
bench/        harness and recorded runs
docs/         method, design log, roadmap, gates, benchmark report
```

`src/core`, `src/gpu` and `src/ui` exist today. Everything else is created by the
milestone that needs it — no placeholder modules.

## Validation policy

Every milestone has gates written down before the code is judged, in
[docs/gates](docs/gates). Tune on the dev set (2D MBB, cantilever), evaluate on a
held-out set (bridge, L-bracket, torsion block, mounting plate) that is not touched
until the last milestone, and publish failures alongside successes. A gate changed
after the fact is a dated amendment, never a silent edit.

Reference numbers are generated, not remembered: the 2D anchor is a literal port of
the published 88-line SIMP code, and the TypeScript implementation must reproduce
its per-iteration trajectory, not just a final compliance someone quoted once.

## Non-goals for v1

Stress constraints. Multi-material. Manufacturing constraints beyond the filter
(overhang, minimum member size, draw direction). Dynamic and nonlinear analysis.
Custom element shapes. A server component of any kind.

## Benchmarking

`docs/BENCHMARKS.md` is generated from [bench/results](bench/results) and refuses to
render malformed records. A number without an adapter, a commit and a device report
is not a benchmark.

## License

MIT — see [LICENSE](LICENSE).

The 2D reference port in `reference/` derives from the published 88-line educational
code and is documented there separately. It is not part of the shipped application.
