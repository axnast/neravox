# Roadmap

Six milestones, in order. Each one has a gate document in [`gates/`](gates) written
**before** the code it judges. A milestone is done when its gates pass, not when the
code exists.

| # | Milestone | Done when | State |
|---|-----------|-----------|-------|
| 0 | Scaffold + device probe | CI green, probe reports adapter and limits, Pages deploy live | **done** |
| 1 | 2D CPU reference SIMP | Matches a literal 88-line port per iteration on MBB and cantilever | **done** except G1.2 (no published compliance) |
| 2 | 3D CPU, matrix-free, Jacobi-PCG | Matches a dense solve; beam deflection within 5%; mesh-refinement convergence | **done** |
| 3 | WebGPU K·u and PCG | Matches the CPU solve inside f32 tolerance; speedup measured and recorded | **done** except G3.5 (second GPU) |
| 4 | Geometric multigrid | Convergence factor ≤ 0.2, h-independent; 1M elements solved in a tab | planned |
| 5 | Features | Heaviside, passive regions, multi-load, symmetry, UI, STL | planned |
| 6 | Ship | Public app, docs, benchmark report, held-out evaluation | planned |

## Milestone 0 — scaffold

Delivered:

- Vite + TypeScript + Vitest, strict `tsc`, CI on every push.
- Device probe: adapter identity, every limit that bounds the solver, derived
  capacity figures, compute round-trip check. Downloadable JSON record.
- Headless capture (`npm run probe`) that launches Chrome/Edge with a throwaway
  profile, reads the probe over CDP, and writes the record — plus an optional
  screenshot, which is how the landing page gets reviewed.
- GitHub Pages deploy workflow.
- Benchmark pipeline: `bench/results/*.json` → `docs/BENCHMARKS.md`, with schema
  validation that fails the build on malformed data.

Gates: [`gates/milestone-0.md`](gates/milestone-0.md).

## Milestone 1 — 2D reference

The 2D problem is the correctness anchor for everything after it, because it is
small enough to compare exactly and well-published enough to compare externally.

- `quad4` plane-stress element, `KE` matching the 88-line code.
- Filter, projection and OC shared with the 3D path — this is the point: milestone 1
  validates the *optimizer*, not a throwaway.
- Literal port of the published listing in `reference/simp88.py`, independent of the
  TypeScript, producing per-iteration trajectories as golden files.

Gates: [`gates/milestone-1.md`](gates/milestone-1.md).

## Milestone 2 — 3D CPU

Matrix-free hex8 operator, Jacobi-preconditioned CG, dense reference solve on a tiny
grid to prove both are right, then physics: rigid-body modes, patch behaviour,
cantilever deflection against Timoshenko beam theory, mesh refinement.

Gates: [`gates/milestone-2.md`](gates/milestone-2.md).

## Milestone 3 — WebGPU

The same operator in WGSL, element-parity dispatches, the whole CG loop inside one
command buffer, convergence checked only every 16 iterations. The gate is parity,
not speed: a fast wrong answer is not progress.

## Milestone 4 — Multigrid

The hard one, and the one that decides the project. Transfers first, then two-grid
with an exact coarse solve, then the full V-cycle, then contrast, then performance.
The abandon criterion is pre-registered in the gate document.

## Milestone 5 — Features

Heaviside continuation, passive regions, multiple load cases, symmetry planes, the
Three.js UI, marching cubes, STL export, watertightness checking.

## Milestone 6 — Ship

Public deployment, complete documentation, the benchmark report generated from
records, one evaluation pass over the held-out set, and — if the printer cooperates —
an optimized bracket and an equal-mass baseline, loaded and measured.

## Non-goals for v1

Stress constraints, multi-material design, manufacturing constraints beyond the
filter, dynamic and nonlinear loads, custom element types, any server-side compute.

## If time runs out

Cut, in this order: Chebyshev smoother, W-cycle, STL decimation, multi-load UI.
Never cut: the parity gates, the true-residual check, the held-out evaluation.
