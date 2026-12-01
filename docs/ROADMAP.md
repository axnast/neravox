# Roadmap

| # | Milestone | Done when |
|---|-----------|-----------|
| 0 | Scaffold + WebGPU smoke test | CI green, smoke test passes on dev machine |
| 1 | 2D CPU reference SIMP | Matches the published reference compliance trajectory on MBB and cantilever (gates in `docs/gates/milestone-1.md`) |
| 2 | 3D CPU, matrix-free, Jacobi-PCG | Matches analytical beam deflection; mesh-refinement convergence |
| 3 | WebGPU K·u and PCG | Matches CPU solution within float32 tolerance; speedup measured |
| 4 | Multigrid preconditioner | Converges at high stiffness contrast; 500k+ elements |
| 5 | Features | Heaviside projection, passive regions, multi-load, symmetry, UI |
| 6 | Ship | Public app, docs, benchmark report |

## Non-goals for v1

Stress constraints, multi-material design, manufacturing constraints (overhang, minimum member size beyond the filter), dynamic loads.
