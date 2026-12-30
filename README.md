# Neravox

**Browser-native topology optimization.** Define a design space, supports and loads;
Neravox searches for the stiffest layout of material that fits a volume budget, then
hands you an STL. SIMP, matrix-free, running on WebGPU in a single tab. No install,
no server, nothing uploaded.

[![CI](https://github.com/axnast/neravox/actions/workflows/ci.yml/badge.svg)](https://github.com/axnast/neravox/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue.svg)](LICENSE)

**Live:** <https://axnast.github.io/neravox/>

> **Status: v0.3.0 (in progress) — milestone 6 of 6 shipped.** The 2D reference matches an independent
> Python port to ~1e-11; the 3D matrix-free PCG matches a dense reference, beam
> theory and mesh refinement; the WebGPU operator and device-side PCG match the
> CPU and run ~37× faster at 64³. The app runs a 32×16×16 cantilever end-to-end on
> the GPU and downloads a watertight STL. The four registered held-out problems
> (bridge, L-bracket, torsion block, mounting plate) were evaluated once with the
> shipped pipeline and no tuning: all watertight, volume error ≤ 7.8e-7, grayness
> ≤ 0.49%. Open: M3's second-GPU check, G4.5's GPU hierarchy (deferred), the
> unproven V-cycle symmetry/SPD guarantee, and the optional physical print
> (G6.5) — protocol and STLs are in [docs/PHYSICAL.md](docs/PHYSICAL.md).
> 0.2.0 closed the correctness-debt list; 0.3.0 is the scale-and-accuracy release —
> see [CHANGELOG.md](CHANGELOG.md) for what has landed.
> See [docs/TECHNICAL-OVERVIEW.md](docs/TECHNICAL-OVERVIEW.md),
> [docs/RESULTS.md](docs/RESULTS.md), [docs/ROADMAP.md](docs/ROADMAP.md),
> [docs/LIMITATIONS.md](docs/LIMITATIONS.md), [docs/gates](docs/gates).

## What it does

```
design space + supports + loads + volume budget
              │
              ▼
     ┌──────────────────┐
     │    SIMP loop     │  ← matrix-free hex8 K·u on the GPU
     │ filter → project │
     │   → OC update    │  ← PCG, Jacobi (multigrid gated separately)
     └────────┬─────────┘
              ▼
       density field
              │
              ▼
 marching tetrahedra → STL
```

A brace that looks like bone, designed in a browser tab.

## The app

The page is the tool, not a demo. It runs the cantilever dev problem end to end:
pick a grid (32×16×16 by default), a design iteration count, a volume fraction,
and whether to run the Heaviside continuation. The design is solved on the GPU,
shown in an orbitable canvas when the run finishes, and exported as a binary STL
that is watertight by construction. Each run reports compliance, volume,
grayness, CG iterations, the worst CG residual, triangle count, and the STL's
volume error against the density field it came from.

On this machine (AMD RDNA-2) the default 32×16×16 / 72-iteration run takes about
**2.3 minutes** and produces a 26,780-triangle STL with zero boundary edges:
6.6443 compliance, 0.82% gray, −2.58% enclosed-volume error. Without WebGPU the
same card runs the CPU fallback at 16×8×8 and says so.

## Quick start

```bash
npm install
npm run dev        # open the printed URL in Chrome or Edge
```

The page probes your adapter and reports the buffer limits that bound a solve on this
machine. Pick a grid, press **Run optimization**, then **Download STL**. The same
report can be downloaded as JSON — it is what every benchmark record is stamped
with. Without WebGPU the page runs the CPU fallback at 16×8×8 and says so.

```bash
npm test           # unit tests + golden trajectories + chaos probe
npm run test:golden
npm run golden     # regenerate golden JSON from the Python reference
npm run typecheck
npm run lint       # ESLint (TypeScript + scripts)
npm run format:check
npm run audit      # npm audit --audit-level=high
npm run check      # typecheck + lint + format + tests + bench:check + build + audit
npm run build
npm run solve:2d -- --problem mbb --plot
npm run solve:3d -- --nx 16 --ny 8 --nz 8 --iterations 20
npm run solve:3d -- --nx 32 --ny 16 --nz 16 --iterations 72 --project --stl=design.stl
npm run m5:bench   # G5.2-G5.4 feature gate measurements
npm run verify:m2  # mesh-independence check (~2 min)
npm run bench      # regenerate docs/BENCHMARKS.md from bench/results/
npm run probe      # headless device capture (needs Chrome/Edge, best-effort)
npm run e2e        # G5.6: headless app run + STL download check (needs Chrome/Edge)
```

## Requirements

- **Runtime:** a WebGPU browser — Chrome or Edge 113+, or Safari 26+. Firefox is
  behind a flag. Without WebGPU the page runs a smaller problem on the CPU
  fallback, and says which path it used.
- **Dev:** Node 20.19+ (matches `package.json`; CI uses Node 22). `npm run probe`
  and `npm run e2e` need Node 22+ (global `WebSocket`) and a local Chrome or Edge.

## Status

| # | Milestone | State |
|---|-----------|-------|
| 0 | Scaffold, device probe, CI, Pages | **done** — [live](https://axnast.github.io/neravox/) |
| 1 | 2D CPU reference SIMP, matched to a literal port | **done** — G1.2 closed 2026-12-06 against the pinned listing under Octave |
| 2 | 3D CPU, matrix-free, Jacobi-PCG | **done** |
| 3 | WebGPU K·u and PCG, parity with CPU | **done** except G3.5 (second GPU) |
| 4 | Geometric multigrid, 1M elements | **G4.1 now passes** — `ρ=0.1534 @32³` and `ρ=0.1558 @128³` (gates ≤ 0.20 / ≤ 0.25, factors within 1.6%); G4.2 `ρ=0.4571 @16³, 0.2446 @32³` (gate ≤ 0.50); G4.3 pair `16→17` iters, growth `1.0625` (pass); G4.4 `solRel=1.528e-7` (pass); G4.5 deferred |
| 5 | Heaviside, passive regions, multi-load, symmetry, UI | **closed** — G5.1–G5.6 all measured; G5.1/G5.5/G5.6 with dated amendments |
| 6 | Public app, docs, benchmark report, held-out evaluation | **done** except G6.5 (physical print not tested — no printer; STLs + protocol delivered) |

Each milestone has pass/fail gates written down **before** the code they judge.
See [docs/gates](docs/gates) and [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

| Release | Theme |
|---------|-------|
| 0.2.0 | correctness debt — GPU lifecycle, true residuals, capacity slots, cancellation, reduced-variable symmetry |
| 0.3.0 | scale and accuracy — real capacity model, device-loss handling, f32 compensated dots, tiled matvec, GPU filter, UI product gaps, CI coverage |

## How it works

Short version; the normative description is [docs/METHOD.md](docs/METHOD.md).

- **Voxel hex8, matrix-free.** One 24×24 element stiffness matrix, reused
  everywhere. The global stiffness matrix is never assembled — `K·u` is computed
  element by element, which is what makes a million elements fit in GPU memory.
- **PCG.** Jacobi-preconditioned, device-side, with a measured true residual. A
  geometric-multigrid V-cycle is implemented and gated separately (M4): after the
  2026-12-06 Chebyshev spectral fix, G4.1 passes at 32³ (ρ=0.1534) and 128³
  (ρ=0.1558), and the PCG-MG deliverable passes G4.3 (16→17 iterations, growth
  1.0625) and G4.4 (17 vs 971, solRel=1.528e-7). The high-contrast factor is a recorded
  limitation, so the shipped app runs the Jacobi path.
- **SIMP + optimality criteria** with a density filter and Heaviside projection
  under continuation.
- **Precision is the main risk.** No `f64` in WebGPU, and topology optimization has
  an enormous stiffness contrast. The escalation plan is in METHOD §7 rather than
  discovered half-way through.
- **STL out.** Marching tetrahedra at 0.5 on the element field, a volume check,
  and a binary STL. The shared-diagonal tetrahedral split makes the surface
  watertight by construction, so no repair pass is needed.

## Repository layout

```
src/core/     grid, mesh, element matrices, fields
src/fem/      matrix-free operators, CPU kernels, problem definitions
src/sim/      filter, projection, passive regions, symmetry, OC
src/solver/   PCG, Jacobi, multigrid, dense reference solve
src/gpu/      device probe, WebGPU operators, WGSL pipelines, GPU SIMP driver
src/export/   marching tetrahedra, topology checks, binary STL
src/ui/       DOM builder, canvas viewer, design card
reference/    literal 2D reference port and golden trajectories
bench/        harness and recorded runs
docs/         method, design log, roadmap, gates, benchmark report, technical overview
```

Project files: [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md),
[COMMERCIAL.md](COMMERCIAL.md) (commercial licensing),
[docs/OBSERVABILITY.md](docs/OBSERVABILITY.md) (what the app logs, and what it
deliberately does not).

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

**PolyForm Noncommercial 1.0.0** — free for personal, hobby, research, educational
and other noncommercial use. **Any commercial use requires a separate written
license from the copyright holder.** See [LICENSE](LICENSE) for the full terms
(including the required copyright notice) and
<https://polyformproject.org/licenses/noncommercial/1.0.0>.

### Using Neravox for commercial work?

The public license does **not** grant commercial use. That includes using the
hosted app or the source for paid engineering, internal company design tools,
products you sell, or a hosted/paid service. To request a commercial license,
email **<kamalsushanta@gmail.com>** with the subject
**“Neravox commercial license”**, or use this link:

<mailto:kamalsushanta@gmail.com?subject=Neravox%20commercial%20license>

Include your company, intended use, deployment (internal or offered to third
parties), rough scale and whether you plan private modifications. You will get
written terms and a quote. **No commercial license exists until it is agreed in
writing.** Full details: [COMMERCIAL.md](COMMERCIAL.md).

Personal, hobby, academic and other noncommercial use needs no permission.

MIT was the license for earlier commits; this license applies from the commit
that introduced it onward. Copies already obtained under MIT keep the rights that
license granted them — relicensing is not retroactive.

The 2D reference port in `reference/` derives from the published 88-line educational
code and is documented there separately. It is not part of the shipped application
and is not covered by the project license.
