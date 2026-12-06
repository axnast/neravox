# Roadmap

Six milestones, in order. Each one has a gate document in [`gates/`](gates) written
**before** the code it judges. A milestone is done when its gates pass, not when the
code exists.

| # | Milestone | Done when | State |
|---|-----------|-----------|-------|
| 0 | Scaffold + device probe | CI green, probe reports adapter and limits, Pages deploy live | **done** |
| 1 | 2D CPU reference SIMP | Matches a literal 88-line port per iteration on MBB and cantilever | **done** — G1.2 closed 2026-12-06 (Octave) |
| 2 | 3D CPU, matrix-free, Jacobi-PCG | Matches a dense solve; beam deflection within 5%; mesh-refinement convergence | **done** |
| 3 | WebGPU K·u and PCG | Matches the CPU solve inside f32 tolerance; speedup measured and recorded | **done** except G3.5 (second GPU) |
| 4 | Geometric multigrid | Convergence factor ≤ 0.2, h-independent; 1M elements solved in a tab | **G4.1 passes and is h-independent**: ρ = 0.1534 at 32³ and 0.1558 at 128³ (gates ≤ 0.20 / ≤ 0.25); G4.2 passes (0.4571 @16³, 0.2446 @32³); G4.3/G4.4 from the earlier record, pair re-measuring; G4.5 deferred (amended 2026-12-06) |
| 5 | Features | Heaviside, passive regions, multi-load, symmetry, UI, STL | **closed** — all gates measured; see gates/milestone-5.md |
| 6 | Ship | Public app, docs, benchmark report, held-out evaluation | **done** except G6.5 (physical print not tested — no printer; artifacts delivered) |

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

- Geometric hierarchy (2:1 coarsening, trilinear prolongation `P`, symmetric
  restriction `R = Pᵀ/8` with `P = 8 Rᵀ`; scaled adjoint `⟨Pc,f⟩=8⟨c,Rf⟩`;
  `R·P` not generally `I`) with matrix-free Galerkin
  coarse operator `A_c = R·A_f·P`, not rediscretised coarse stiffness. Density is
  restricted before coarse operators are updated; rediscretised coarse operators
  supply only an approximate diagonal. **Chebyshev-4 damped smoother**
  (`chebyshev=4`, `omegaScale=1.6`, `lambdaMin=lambdaMax/10`, V(2,2); fallback
  damped Jacobi `chebyshev=0`; ω chosen per level from a power estimate of
  ρ(D⁻¹K)); coarsest dense `f64 LDLᵀ`. Optional `coarseIters=40` near-exact
  level-1 solve. The generalised `Preconditioner` interface in `src/solver/cg.ts`
  accepts either a Jacobi diagonal or a hierarchy.
- G4.1 **passes and is h-independent** after the 2026-12-06 Chebyshev spectral
  fix: **ρ = 0.1534** at 32³ (gate ≤ 0.20) and **ρ = 0.1558** at 128³ (gate
  ≤ 0.25), the two factors within 1.6%. The 20-step power estimate of λmax was
  12% low at 64³, which made the Chebyshev polynomial amplify the modes above
  its interval (the 64³ V-cycle diverged at 3.14/cycle). With 60 steps + a 5%
  margin the 64³ probe is 0.155. The PCG-MG pair and G4.4 are being re-measured
  on the fixed tree; the earlier record passed them.
- G4.2 **pass (amended 2026-12-04)**: the high-contrast failure came from a
  density-restriction order bug that made the coarse V-cycles stagnate. After
  the fix, a near-exact iterative solve of the level-1 Galerkin system
  (`coarseIters = 40`, PCG preconditioned by the rest of the hierarchy) gives
  **ρ = 0.4544** at 16³ (gate ≤ 0.50). A direct two-grid solve gives 0.4556
  with the shipped Chebyshev-4 smoother, so the smoother is sufficient.
  **32³ confirmation measured:** **ρ = 0.2439** (11 samples, `coarseIters=40`;
  official `mg-bench` 20-cycle + standalone 16-cycle variants recorded in
  `docs/gates/milestone-4.md`; registered ρ=0.4544@16³ unchanged).
- G4.2's smoothed (operator-dependent) prolongation was measured and rejected
  earlier — it fixes the two-grid factor (0.52 → 0.44 at k=1) but not the old
  multilevel cycle (0.857 → 0.846) and costs 4.7× per cycle. The negative result
  remains in the amendment log; it is not the reason for the pass above.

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

Delivered: all four held-out problems implemented and evaluated once with the
shipped pipeline (no tuning) on 2026-12-05; records in `bench/results/`,
report regenerated in `BENCHMARKS.md`; the app builds and the Pages workflow
deploys it. The physical print (G6.5) is **not tested** — no printer in the build
environment — but the STLs and the measurement protocol are in `bench/stl/` and
[`PHYSICAL.md`](PHYSICAL.md).

## Non-goals for v1

Stress constraints, multi-material design, manufacturing constraints beyond the
filter, dynamic and nonlinear loads, custom element types, any server-side compute.

## If time runs out

Cut, in this order: Chebyshev smoother, W-cycle, STL decimation, multi-load UI.
Never cut: the parity gates, the true-residual check, the held-out evaluation.
