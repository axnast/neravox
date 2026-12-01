# Milestone 2 gates: 3D CPU, matrix-free, Jacobi-PCG

**Status: REGISTERED** 2026-12-01. Not yet run.

Milestone 2 proves the 3D operator is right before any of it moves to the GPU. The
ordering of these gates matters: a physics check (beam deflection) can pass with an
element matrix that is subtly wrong, while a dense-solve comparison cannot.

## Gates

| Gate | Metric | Pass threshold |
|------|--------|----------------|
| G2.1 | Rigid-body modes: `K u_rb` for all 6 modes | `‖K u_rb‖ / (‖K‖·‖u_rb‖) < 1e-12` in f64 |
| G2.2 | Matrix-free `K·u` vs assembled dense `K` (3×3×3, random `u`) | relative L2 < 1e-12 |
| G2.3 | Symmetry of the operator | `‖K − Kᵀ‖ / ‖K‖ < 1e-13` |
| G2.4 | PCG vs dense LDLᵀ (4×3×3 = 192 DOF) | relative error in `u` < 1e-9, iterations < `n_dof` |
| G2.5 | Element scaling | `‖k_e(2h) − 2·k_e(h)‖ / ‖k_e(h)‖ < 1e-12` |
| G2.6 | Cantilever tip deflection vs Timoshenko beam | within 5% at `L/h ≥ 16`, `W/h ≥ 5` |
| G2.7 | Mesh refinement | error in tip deflection falls monotonically over three refinements |
| G2.8 | Masked boundary conditions | `u = 0` on every fixed DOF to 1e-15; reactions sum to the applied load to 1e-9 |
| G2.9 | Throughput | ≥ 50M element-DOF/s per core on 32³, f64, single-threaded |
| G2.10 | Mesh independence of the optimum | final compliance at 32×16×16 vs 64×32×32 within 5%, `r_min` scaled with `h` |

G2.1 and G2.2 catch different bugs. G2.1 catches a wrong `B`/`D`/quadrature: a
stiffness matrix that resists rigid-body motion. G2.2 catches wrong assembly,
gather order and DOF mapping, which rigid-body motion cannot see.

G2.6 is deliberately loose. A voxel cantilever with solid hex8 elements exhibits
shear and Poisson effects that Euler-Bernoulli theory does not model, so a tight
threshold here would measure the theory's error, not the code's. The value of the
gate is order-of-magnitude correctness plus monotone refinement (G2.7).

## Deliverables

- `src/core/hex8.ts`, `src/core/mesh.ts`, `src/core/fields.ts`
- `src/fem/operator.ts`, `src/fem/cpu/elementScatter.ts`, `src/fem/cpu/diagonal.ts`
- `src/solver/cg.ts`, `src/solver/jacobi.ts`, `src/solver/dense.ts` (test-only)
- `src/fem/problems/cantilever.ts`
- `tests/unit/{hex8,operator,cg}.test.ts`
- `tests/golden/cantilever-3d.json` — the first 3D trajectory, frozen for regression

## Exit

A 32×16×16 SIMP cantilever that is visually recognisable against a published result,
100 design iterations in under 3 minutes on the dev machine, with the trajectory
recorded.

## Amendments

_None yet._
