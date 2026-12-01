# topopt-web

Browser-native 3D topology optimization (SIMP) running on WebGPU. Define a design space, supports and loads; get the stiffest material layout for a volume budget; export an STL for printing. No install, no server.

> Status: **scaffold.** Nothing here optimizes anything yet. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Quick start

```bash
npm install
npm run dev        # open the printed URL in Chrome/Edge; the page runs a WebGPU smoke test
npm test           # unit tests
npm run typecheck
```

## Method (planned)

- Voxel grid, hex8 elements, matrix-free K·u (one shared 24×24 element stiffness matrix)
- Preconditioned CG with geometric multigrid
- SIMP + optimality-criteria update, density filter, Heaviside projection
- Marching cubes → STL export

## Validation policy

Every milestone has pass/fail gates written down in `docs/gates/` **before** the code that is judged by them is run. Tune on the dev problems, report on held-out ones, and publish failures as well as successes. Changes to a gate after the fact are dated amendments, never silent edits.

## License

MIT
