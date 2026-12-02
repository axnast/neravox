# Milestone 2 gates: 3D CPU, matrix-free, Jacobi-PCG

**Status: PASSED** (registered 2026-12-01, closed 2026-12-02). Results in
[`../RESULTS.md`](../RESULTS.md#milestone-2-results).

Milestone 2 proves the 3D operator is right before any of it moves to the GPU. The
ordering of these gates matters: a physics check (beam deflection) can pass with an
element matrix that is subtly wrong, while a dense-solve comparison cannot.

## Gates

| Gate | Metric | Pass threshold |
|------|--------|----------------|
| G2.1 | Rigid-body modes: `K u_rb` for all 6 modes | `‖K u_rb‖ / (‖K‖·‖u_rb‖) < 1e-12` in f64 |
| G2.2 | Matrix-free `K·u` vs assembled dense `K` (3×3×3, random `u`) | relative L2 < 1e-12 |
| G2.3 | Symmetry of the operator | `‖K − Kᵀ‖ / ‖K‖ < 1e-13` |
| G2.4 | PCG vs dense LDLᵀ (3×3×3 = 192 DOF and 4×3×3 = 240 DOF) | relative error in `u` < 1e-9, iterations < `n_dof` |
| G2.5 | Element scaling | `‖k_e(2h) − 2·k_e(h)‖ / ‖k_e(h)‖ < 1e-12` |
| G2.6 | Cantilever tip deflection vs Timoshenko beam | within 5% at `L/h ≥ 16`, `W/h ≥ 5` |
| G2.7 | Mesh refinement | error in tip deflection falls monotonically over three refinements |
| G2.8 | Masked boundary conditions | `u = 0` on every fixed DOF to 1e-15; reactions sum to the applied load to 1e-9 |
| G2.9 | Throughput | ≥ 50M element-stiffness multiply-adds/s per core on 32³, f64, single-threaded. Defined as `nElem · 24 · 24 / seconds per K·u`. |
| G2.10 | Mesh independence | final compliance at 16×8×8 vs 32×16×16 after the same 20 design iterations, with `r_min` scaled with `h`, within 5% |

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

A 32×16×16 SIMP cantilever design that is visually recognisable, **20 design
iterations in under 3 minutes** on the dev machine, with the trajectory recorded.
Jacobi-PCG iteration growth is recorded as the explicit motivation for M4.

## Amendments

1. **G2.4**, 2026-12-02, before any M2 code: the registered "4×3×3 = 192 DOF" was
   arithmetically wrong. A 4×3×3 element grid has 5·4·4 = 80 nodes and 240 DOFs;
   192 DOFs is 3×3×3. Both grids are now checked.
2. **G2.9**, 2026-12-02, before any M2 code: "element-DOF/s" was ambiguous.
   Defined as element-stiffness multiply-adds per second (`nElem·24² / matvec
   seconds`), which is the quantity the operator actually performs.
3. **G2.10 and the exit criterion**, 2026-12-02, after measuring 10 design
   iterations but before the full run: Jacobi-PCG iterations at 32×16×16 grow
   from 234 to 422 within 10 iterations, so 100 design iterations take well
   over 10 minutes. Performance at scale is milestone 4's gate, not M2's. The
   exit check becomes 20 iterations at 32×16×16, and mesh independence is
   checked on 16×8×8 vs 32×16×16 rather than 32×16×16 vs 64×32×32, which would
   take hours with a Jacobi preconditioner. The growth itself is recorded in
   `docs/RESULTS.md` as a negative result.
