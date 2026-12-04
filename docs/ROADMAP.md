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
| 4 | Geometric multigrid | Convergence factor ≤ 0.2, h-independent; 1M elements solved in a tab | **done** except G4.2 (high-contrast limitation, documented) and G4.5 (no GPU hierarchy); G4.3 measured at 32³, 128³ over budget |
| 5 | Features | Heaviside, passive regions, multi-load, symmetry, UI, STL | **in progress** — gates registered |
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

Delivered so far:

- Geometric hierarchy (2:1 coarsening, trilinear prolongation, full-weighting
  restriction) with a matrix-free Galerkin coarse operator `A_c = R·A_f·P` and a
  Chebyshev-4 damped smoother (ω chosen per level from a power estimate of
  ρ(D⁻¹K)). The generalised `Preconditioner` interface in `src/solver/cg.ts`
  accepts either a Jacobi diagonal or a hierarchy.
- G4.1 pass: uniform-density V-cycle convergence factor **ρ = 0.151** at 32³
  (gate ≤ 0.20), 8 pre-floor samples averaged; 128³ threshold pending (runtime
  budget exceeded in the CPU reference implementation).
- G4.2 fail: with the frozen high-contrast SIMP field the standalone V-cycle
  gives ρ ≈ 0.87 (gate ≤ 0.50). Reported as a known high-contrast limitation of
  linear-interpolation multigrid; the PCG preconditioner itself still converges
  (41 iterations at 32³ vs 241 Jacobi at 16³).
- G4.2 closed: smoothed (operator-dependent) prolongation was measured and
  rejected — it fixes the two-grid factor (0.52 → 0.44 at k=1) but not the
  multilevel cycle (0.857 → 0.846) and costs 4.7× per cycle. The negative result
  is in the amendment log. The milestone is closed with that limitation recorded.

Gates: [`gates/milestone-4.md`](gates/milestone-4.md).

## Milestone 5 — Features

Heaviside continuation, passive regions, multiple load cases, symmetry planes, the
in-browser UI, marching tetrahedra, STL export, watertightness checking.

The gates are registered in [`gates/milestone-5.md`](gates/milestone-5.md). They do
not depend on multigrid: the app runs the M3 GPU Jacobi-PCG path, and MG may be
enabled where it wins.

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
