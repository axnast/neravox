# Neravox technical overview

**Version:** `0.2.0`  
**Status:** 0.2.0 — correctness release on the shipped v1; M6 `G6.1`–`G6.4` pass; `G6.5` not tested  
**License:** PolyForm Noncommercial 1.0.0; commercial use requires a separate written licence

Neravox is a browser-native 3D topology-optimization application. It finds the
stiffest layout of a continuum inside a voxel design space under a volume
constraint, then extracts a watertight binary STL. It is a static client-only
app: no server, no upload, no telemetry, no runtime dependency.

This document is a technical summary. The normative numerical specification is
[`METHOD.md`](METHOD.md); measured results and known gaps are in
[`RESULTS.md`](RESULTS.md); benchmark evidence is in
[`BENCHMARKS.md`](BENCHMARKS.md).

---

## 1. What it does

```text
minimise    c(x) = fᵀ u                         (compliance; smaller = stiffer)
subject to  K(x) u = f                          (equilibrium)
            Σ_e v_e x_e ≤ V* Σ_e v_e            (volume budget)
            0 ≤ x_e ≤ 1                         (material density)
```

- **Discretization:** regular `nx × ny × nz` voxel grid of `hex8` elements; node
  lattice `(nx+1)(ny+1)(nz+1)`; `x`-fastest element and node indexing; 24 local
  DOFs per element; node-major displacement `u[3·node + c]`.
- **Material:** isotropic elasticity `E = 1`, `ν = 0.3`; SIMP stiffness
  `E_e = E_min + x_e^p (1 − E_min)`, `E_min = 1e-6`, `p = 3`.
- **Fixed supports:** zero prescribed displacement; fixed DOFs are masked and
  identity-masked, not compacted away.
- **Loads:** applied point/traction-style nodal loads; v1 UI exposes one load
  case; the data model carries `loadCases` and weighted multi-load.
- **Optimization:** density filter cone `r_min = 1.5h`, backward pass included;
  Heaviside projection `η = 0.5`, `β = 1 → 2 → 4 → 8 → 16 → 32`; optimality
  criteria update, move limit `0.2`, damping `1/2`, volume bisection to `1e-6`.
  β advances on a fixed schedule (`iterationsPerBeta` design iterations per β),
  not on a measured design change.
- **Shipped defaults in the app / M6 pipeline:** 72 iterations; projection on;
  `iterationsPerBeta = 12`; `cgMaxIterations = 2000`; `volumeFraction = 0.3`;
  `E_min = 1e-6`; `p = 3`; `h = 1`.
- **Passive regions:** reserved-void / reserved-solid regions are re-clamped
  after every update and are bit-exact; H2 measures `maxPassiveDeviation = 0`.
- **Symmetry:** symmetry planes are an index map over reduced variables;
  sensitivities are collapsed by summing mirrored entries.
- **Multiple loads:** same operator/diagonal shared across cases; RHS differs;
  sensitivities add; `evaluateCompliance` scores finished designs.

The 2D path shares filter, projection, OC and CG code with 3D; only element
dimension differs. The standalone `reference/simp88.py` is an independent M1
anchor and is not part of the shipped application.

---

## 2. Architecture

```text
src/core/       grid, mesh, hex8 element, fields, constants, structured logging
src/fem/        matrix-free operators, CPU kernels, problem definitions
src/sim/        density filter, Heaviside, passive regions, symmetry, OC
src/solver/     f64 CPU PCG, Jacobi, banded/dense reference, geometric multigrid
src/gpu/        WebGPU device probe, WGSL pipelines, GPU operator, device-side PCG, GPU SIMP
src/export/     marching tetrahedra, mesh stats/watertightness, binary STL
src/ui/         DOM builder, canvas viewer, design card; no UI framework
src/labs/       2D/3D CLI entry points
reference/      independent 88-line 2D reference port and golden generator
scripts/        build/e2e/benchmark/gate harnesses
bench/results/  committed JSON evidence records
docs/           method, design log, roadmap, gates, benchmarks, results, physical test
```

### Numerical core

- **No assembled global `K`.** Element stiffness `k_e^0` is shared. `K u` is
  applied element-wise. CPU scatters serially; GPU writes per-element partials
  and reduces over an incident-element table (two dispatches, no atomics,
  deterministic order).
- **CPU reference is f64 TypeScript.** WebGPU fields are `f32`. CPU fallback is
  used when WebGPU is unavailable; `?nogpu` forces it.
- **Linear solve:** standard preconditioned conjugate gradients from `u₀ = 0`.
  Jacobi preconditioner `M = diag(K)`, recomputed once per design iteration.
  Residual criterion `‖r‖ / ‖b‖ < tol`. **True residual** `b − K u` is
  recomputed every 25 iterations and reported; recursive residual drift is not
  trusted. `worstResidual` is the largest true residual `b − Kx` measured at the
  returned `x` over the design iterations (0.2.0 computes it at the returned `x`
  rather than from the recursive recurrence).
- **Multigrid:** separate CPU geometric hierarchy. 2:1 coarsening to `2³`;
  full-weighting restriction; trilinear prolongation `P = 8 Rᵀ`; matrix-free
  Galerkin coarse operator `A_c = R A P`; damped-Jacobi / Chebyshev smoothers;
  fixed linear V-cycle used as a CG preconditioner. The cycle is deterministic
  (fixed Chebyshev weights); the smoother is a polynomial in `D⁻¹K`, so it is
  self-adjoint, and `apply` restores the identity rows on fixed DOFs, so the
  cycle is symmetric to round-off on the whole space (2026-12-31,
  `tests/unit/multigrid/symmetry.test.ts`). **The shipped app uses GPU
  Jacobi-PCG; multigrid is validated in `src/solver`, not claimed in the UI.**
- **Fixed-DOF convention:** `(K u)[d] = u[d]`, `b[d] = 0` for fixed `d`, keeping
  system SPD.
- **Output mesh:** marching tetrahedra at iso `0.5`; shared-diagonal tetra split;
  binary STL; topology checks for boundary edges, non-manifold edges, duplicate
  triangles, positive volume, re-parse identity, enclosed-volume error.
- **No repair pass.** Watertightness is construction + measured, not patched
  after the fact.

### Browser app

- **Stack:** TypeScript, Vite, WebGPU; no UI framework; no runtime package;
  static `dist/` output.
- **`src/main.ts`:** page shell, device probe, diagnostics, licence/footer links.
- **`src/ui/app.ts`:** actual design card. `__neravox` exposes automation hooks:
  `app`, `run()`, `download()`, `report`, `error`. Used by e2e; not public API.
- **`src/ui/viewer.ts`:** orbit canvas renderer; no Three.js.
- **Default app problem:** `cantilever3D`, `32×16×16`, `h=1`, volume `0.3`.
- **CPU fallback:** `?nogpu`; smaller grid; `cg=0` display where applicable; CPU
  max iterations capped; app says CPU fallback.
- **No network after load:** static assets only; no analytics/telemetry; no
  server-side compute; no storage of designs.
- **Structured logging:** `src/core/log.ts` `logEvent` writes one prefixed JSON
  line to console: `[neravox] { ... }`. Events: `run:start`, `run:done`,
  `run:error`, `stl:download`, plus UI fallbacks where wired. Caller context
  cannot override `level`, `event`, `at`. Nothing is transmitted. See
  [`OBSERVABILITY.md`](OBSERVABILITY.md).

### Deployment

- **Vite build** `tsc --noEmit && vite build`.
- **GitHub Pages** `.github/workflows/deploy.yml`, deploys `dist/`.
- **CI** `.github/workflows/ci.yml`: audit, typecheck, lint, format check, tests,
  `bench:check`, build.
- **`npm run check`** runs typecheck + lint + format + tests + `bench:check` +
  build + audit.
- **Public URL:** `https://axnast.github.io/neravox/`.
- **Client-only security:** no secrets in app; no remote compute; no post-load
  requests in e2e.

---

## 3. Benchmarking and provenance

Neravox treats benchmarks as evidence, not screenshots.

### Record model

`bench/results/*.json`, one JSON per run:

- `tool: "neravox"`, `schema: 1`, `kind`, `timestamp`;
- `kind: "device-probe"` or `kind: "solve"`;
- adapter identity (`vendor`, `architecture`, `device`, `description`);
- `isFallbackAdapter` / `fallbackAdapter`; software/fallback adapters are marked
  and not performance claims;
- WebGPU `limits` and `features`;
- `gitSha` / `provenance.gitSha`, `provenance.commit`, `commitTime`,
  `commitSubject`, `branch`, `remote`, `dirty`, `appBuildCommit`;
- `timestamp`, `recordGeneratedAt`, `command`, `workingDirectory`, `dist`;
- `machine`: hostname, platform, arch, OS release, Node version, CPU count/model,
  memory; browser path and `userAgent` in `provenance`;
- solve fields: `problem`, `grid`, `elements`, `dof`, `iterations`,
  `cgIterations`, `solveMs`, `ms`, `volumeFraction`, `compliance`, `adapter`,
  `fallbackAdapter`, mesh/STL stats. `null` means not captured, not zero.

### Generated report

`npm run bench` reads every `*.json` in `bench/results`, validates, and rewrites
`docs/BENCHMARKS.md` between `<!-- bench:begin -->` and `<!-- bench:end -->`.
`npm run bench:check` validates without writing. Nothing in the table is
hand-edited. A number without adapter, commit, device and record is not quoted.

### Actual browser application record

The M6 held-out records are **CPU f64 reference** runs. Separately, a real
**browser / WebGPU application** record is committed:

```text
bench/results/e2e-app-2026-12-05T14-32-42-061Z-7f11403.json
```

Captured with:

```bash
npm run e2e:bench
# = npm run build
# + drive real dist/ in headless Chrome over CDP
# + run 32x16x16, 72 iterations on actual WebGPU
# + download and independently re-check binary STL
# + assert no post-load requests and CPU fallback
# + emit machine/commit-stamped bench/results/*.json
# + npm run bench
```

**This record, measured on `MagicBook14`:**

| Field | Value |
|---|---|
| Source | `actual-browser-app`, `e2e`, `path=gpu` |
| App commit | `7f114030b328e64237898502e4db2c1304bda512` (`7f11403`) |
| Source tree at capture | `dirty=false`, `sourceTree=clean` |
| Timestamp | `2026-12-05T14:32:42.061Z` UTC |
| Browser | headless Chrome `158.0.0.0`, Windows x64 |
| Machine | `MagicBook14`, Windows 11 `10.0.26300`, x64, Node `v24.19.0` |
| CPU | AMD Ryzen 5 5500U with Radeon Graphics, 12 CPUs, ~16.47 GB RAM |
| WebGPU adapter | `amd`, `rdna-2`, `fallbackAdapter=false` |
| WebGPU limits | storage binding `2147483644`, max buffer `2147483648`, 8 storage buffers/stage, 4 bind groups, 256 invocations/workgroup |
| Problem | `cantilever-app`, `32x16x16`, 8,192 elements, 72 iterations |
| Total wall time `ms` | **131,540 ms** = **131.5 s** |
| Optimizer `ms` inside app | **131,329.1 ms** |
| Compliance | **6.644277733945114** |
| Volume fraction | **0.3000006294010193** |
| Grayness | **0.0081787109375** |
| Worst true residual | **0.22763686793745555** |
| STL | 26,780 triangles, `1,339,084` bytes, `neravox-cantilever-32x16x16.stl` |
| Watertightness | boundary edges `0`, non-manifold `0`, duplicate triangles `0`, no problems |
| STL volume error | **−2.58%** vs field volume; STL volume `2394.3052545`, field `2457.6051561` |
| No post-load requests | **true** (`postLoadRequests=0`) |
| CPU fallback check | shown `true`, `path=cpu` |
| `cgIterations` | `null` in browser record; app does not expose aggregate CG in `DesignRun` |
| `solveMs` | `null` in browser record; `ms`/`optimizerMs` total app time, not pure linear-solve time |

`docs/BENCHMARKS.md` has a generated `cantilever-app` row for this record. Its
`CG its` and `Solve` cells are blank because those fields are not captured;
`Total` uses `ms`.

### Timing boundaries are not inconsistent data

Several browser numbers in `docs/RESULTS.md` are **separate runs**:

- `138.9 s` — earlier M5 G5.6 wall time in tab.
- `96.7 s` — M6 `npm run e2e` `report.run.wallMs`.
- **`131.5 s` / `ms=131,540`** — this `npm run e2e:bench` run, total `wallMs`
  around `__neravox.run()`; `optimizerMs=131,329.1 ms`; `solveMs=null`.
- Held-out CPU `ms` is CPU reference total, not browser WebGPU.

Different commands, machines, boundaries and dates explain the difference; it is
not contradictory data. Use same command + commit + adapter + machine + boundary
for comparisons.

---

## 4. Validation results

All results below are from committed records in `docs/RESULTS.md`, gate documents
under `docs/gates/`, generated `docs/BENCHMARKS.md`, or `npm run check`. Gates
are registered before code. Amendments are dated and old text preserved.

### Milestone 1 — 2D reference (`docs/gates/milestone-1.md`)

- `G1.1 T1`: max relative error `3.14e-12` MBB / `2.14e-12` cantilever; gate `1e-11`.
- `G1.1 T2/T3`: `9.60e-12`, `1.62e-11`; gates `1e-10`, `1e-9`.
- `G1.3`: `|V/V* − 1| = 8e-6`; gate `1e-3`.
- `G1.4`: `c_final/c_init = 0.232`; gate `[0.10,0.50]`.
- `G1.5`: `H=Hᵀ` to `1e-15`.
- `G1.6`: byte-identical repeated runs.
- `G1.2`: pass — Octave 11.3.0 run of the pinned listing gives `233.7146` vs golden `233.714573` (`ft=2`, `1.2e-7`) and `216.8137` vs `216.813663` (`ft=1`); gate `2%`.
- Chaos probe reverses global reductions; `r_200 = 1.039e-13`.
- Example trajectory MBB `ft=2`: final compliance `233.714573`, `c/c_init=0.232`.

### Milestone 2 — 3D CPU, matrix-free (`docs/gates/milestone-2.md`)

- `G2.1`: six rigid-body modes `‖Ku‖/(‖K‖‖u‖) < 1e-12`, f64.
- `G2.2`: matrix-free vs dense, rel L2 `< 1e-12`.
- `G2.3`: `‖K−Kᵀ‖/‖K‖ < 1e-13`.
- `G2.4`: PCG vs dense `LDLᵀ`, rel error `< 1e-9`.
- `G2.5`: `k(2h)=2k(h)` to `1e-12`.
- `G2.6`: tip deflection vs Timoshenko `4.277% → 3.380% → 2.811%` at nx `16→24→32`.
- `G2.7`: error monotonic.
- `G2.8`: fixed DOFs zero; reaction balance `1e-9`.
- `G2.9`: `303.9M` element-stiffness MACs/s; `62.1 ms` matvec at `32³`.
- `G2.10`: `16×8×8` vs `32×16×16`, `h=1→0.5`: `28.170154` vs `29.320203`, `4.08%`.
- Frozen `16×8×8`, 20 iterations: `c=28.170154`, 202 CG at last step.

### Milestone 3 — WebGPU (`docs/gates/milestone-3.md`)

- `G3.1`: GPU vs f64 CPU `K·u`, rel `4.74e-9`.
- `G3.2`: solution rel `1.09e-6`; measured residual `7.92e-6`; gate `1e-5`; CPU `6.4e-11`.
- `G3.3`: `16×8×8`, 20 iters: CPU `28.170154`, GPU `28.163826`, `0.0225%`; `99.71%` solid/void; `max|x−x_cpu|=0.00294`.
- `G3.4`: `64³`, upload+readback: CPU `439 ms`, GPU `11.9 ms`, `36.9×`.
- **`G3.5` open:** only one real adapter; Edge same AMD RDNA-2; no second vendor; no software substitution.
- f32 CG stalls around `8e-6`; known ceiling recorded; no claim of f64 GPU.
- Actual browser e2e latest here: `worstResidual=0.22763686793745555`; earlier M5 record `0.2276`.

### Milestone 4 — geometric multigrid (`docs/gates/milestone-4.md`)

- `G4.1`: uniform V-cycle `ρ=0.1534` at `32³` (gate `≤0.20`) and `ρ=0.1558` at `128³` (gate `≤0.25`) - **pass, h-independent** (within 1.6%).
- `G4.2`: high-contrast `ρ=0.4571` at `16³`; gate `≤0.50`; `32³` `ρ=0.2446` (official harness 2026-12-06; the registered historical value is `0.4544`).
- `G4.3`: after the fix, `32³→128³` pair `16→17`, growth `1.0625` (gate ≤1.5×), both converged; residuals `9.49e-7` / `3.49e-7`.
- `G4.4`: MG-PCG vs Jacobi `64³`, solution rel `1.528e-7` (gate <1e-5); `17` vs `971` iterations.
- **`G4.5` deferred** (amended 2026-12-06): no GPU hierarchy; the app ships GPU Jacobi-PCG and the CPU hierarchy is the validated deliverable.
- Recorded high-contrast limitation; density restriction order bug fixed; smoothed prolongation measured/rejected.
- **Shipped app uses GPU Jacobi-PCG, not multigrid.**

### Milestone 5 — features + app (`docs/gates/milestone-5.md`)

All registered gates measured. Feature set:

- Heaviside β-continuation; passive reserved void/solid; multiple load cases;
  symmetry planes; in-browser UI; canvas viewer; binary STL; watertight checks.
- `G5.1` projection; `G5.2` passive; `G5.3` multi-load; `G5.4` symmetry;
  `G5.5` watertight STL; `G5.6` actual headless browser e2e.
- `G5.5`: marching tets; `0` boundary; `0` non-manifold; `0` duplicate; positive
  volume; re-parse; enclosed volume within `3%`; typical M6 error `≤1.23%`.
- `G5.6` latest browser record here: `0` post-load requests; CPU fallback;
  no `meshProblems`; STL `26,780` triangles; `−2.58%`; `worstResidual` recorded.
- `E_min=1e-6` retained to keep high contrast inside f32 range.

### Milestone 6 — ship (`docs/gates/milestone-6.md`)

- `G6.1` **pass:** four held-out problems, **one no-tuning pass**, shipped
  pipeline; no per-problem threshold chasing. Frozen `72` iterations, `β=1→32`,
  f64 PCG `1e-4`, `cgMaxIterations=2000`, volume tol `1e-4`, `E_min=1e-6`,
  `p=3`, `r_min=1.5`, `h=1`. Committed `bench/results/heldout-*.json`; STLs
  `bench/stl/*.stl`.
- `G6.2` **pass:** `npm run bench` generated report; `npm run bench:check` `0` problems.
- `G6.3` **pass:** `npm run build`, e2e, Pages deploy, no post-load requests.
- `G6.4` **pass:** README/ROADMAP/RESULTS/gates/docs updated to measured numbers.
- `G6.5` **not tested:** no printer/load hardware; optimized L-bracket +
  equal-mass protocol in `PHYSICAL.md`; STLs delivered. Not counted as a physical
  result.
- `npm run check` currently: **24 test files, 103 tests**; `bench:check` valid;
  Prettier/lint/typecheck/build/audit clean.

**M6 held-out results (CPU f64 reference, commit `23110f3`, 2026-12-05T12:25:49Z):**

| Case | Grid | Elements | DOF | CG its | Total | Compliance | Volume error | Grayness | Watertight STL | STL volume error |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|
| H1 bridge | `32x16x8` | 4,096 | 15,045 | 194 | 94.0 s | 1.017896 | `7.74e-7` | `0.488%` | yes | `−1.23%` |
| H2 L-bracket | `32x32x16` | 16,384 | 53,856 | 504 | 1025.3 s | 4.272033 | `6.34e-8` | `0.006%` | yes | `−0.31%` |
| H3 torsion block | `32x16x16` | 8,192 | 27,744 | 274 | 268.7 s | 0.023848 | `2.55e-7` | `0.049%` | yes | `−0.43%` |
| H4 mounting plate | `32x32x8` | 8,192 | 29,295 | 135 | 142.0 s | 1.696655 | `3.91e-7` | `0.098%` | yes | `−0.81%` |

- H2 `PASSIVE_VOID=-1`; 4,096 void elements; `maxPassiveDeviation=0`;
  material volume fraction `0.30000008`; global fraction `0.22500006`.
- **Honest negative:** `designChangeConverged=false` on all four. PCG converged;
  `change ≤ 0.01` was not reached inside 72 iterations. `solverConverged=true`.
- Pre-run contradictions corrected and dated before running: H2 load face moved
  to `0 ≤ j < ny/2`; H4 supports are `3×3` patches on `k=0` only.

---

## 5. Quality policy

1. **Gates before code.** A number without a registered threshold and record is
   not a pass.
2. **No silent edits.** Gate changes are dated amendments preserving old text.
3. **No hidden tuning on held-out.** M6 frozen pipeline; one no-tuning pass.
4. **Independent oracles.** Dense `LDLᵀ`, Gauss quadrature, Python reference,
   CPU-vs-GPU parity, golden trajectories, re-parse STL, reversed reductions.
5. **True residuals.** Not trusting recursive CG residual; recomputed and checked.
6. **f32 honesty.** GPU uses f32; known residual ceiling recorded; f64 CPU
   reference; software fallback not a performance claim.
7. **Watertight by construction + verification.** No silent mesh repair.
8. **Provenance.** Benchmark `schema`, `timestamp`, `gitSha`, adapter, limits,
   device, machine; no number without a record.
9. **No regressions.** TypeScript strict `noUncheckedIndexedAccess`; Vitest;
   `npm run typecheck`, `lint`, `format:check`, `test`, `bench:check`, `build`,
   `audit`; CI + Deploy.
10. **Honest known limitations.** Open gates not hidden.

---

## 6. Known limitations / non-goals

### Numerical / physical

- **Compliance only; not stress.** No von Mises, buckling, safety factor,
  failure criteria, fatigue, dynamics, nonlinear material, contact.
- **No manufacturing constraints beyond density filter + Heaviside + passive
  regions + symmetry.** No min member, overhang, connectivity guarantee, slope
  limit, cost, printability, equal-mass baseline automation.
- **No multi-material.** No per-element material assignment; `E=1`, `ν=0.3`.
- **No custom elements.** Hex8 / quad4 reference only.
- **No prescribed nonzero displacement.** Zero displacement supports only.
- **f32 GPU residual ceiling.** GPU is not f64; worst true residuals recorded;
  CPU f64 reference remains. `E_min=1e-6` chosen for conditioning.
- **`designChangeConverged=false` on M6.** PCG converged; 72-iteration cap did
  not reach `change ≤ 0.01`. Do not claim full optimality.
- **Volume is constrained; compliance is optimized.** STL enclosed volume can
  differ `≤3%` in e2e; typical M6 `≤1.23%`; STL is extracted at `0.5`.
- **Grayness remains.** No guarantee fully binary `0/1`; projection reduces it;
  measured grayness reported.
- **Physical print not tested.** `G6.5`; no printer/measurement hardware; need
  print, equal-mass baseline, known loads, deflection measurement per
  `PHYSICAL.md`.
- **External compliance anchor closed.** `G1.2` passes against the pinned listing under GNU Octave 11.3.0 (`233.7146` vs `233.714573`, `1.2e-7`); the paper itself prints no numeric compliance.
- **Second GPU not tested.** `G3.5`; only AMD RDNA-2 observed; no cross-vendor
  performance claim; software fallback marked not benchmarked.
- **Multigrid gaps.** `G4.1` now passes at `32³`/`128³` after the Chebyshev spectral fix; V-cycle symmetry/SPD is still not proven (no symmetric-preconditioner claim); `G4.5` deferred (no GPU hierarchy); high-contrast limitation documented; **app uses GPU Jacobi-PCG**.
- **CPU fallback is smaller/slower.** `?nogpu` / no WebGPU; CPU max iterations
  capped; not a WebGPU performance number.
- **No WebGPU in unsupported browser.** Chrome/Edge/Safari WebGPU requirements;
  headless capture requires Chrome/Edge + `CHROME_PATH`.

### Platform / security

- **Client-only, not a server FEA service.** No accounts, sharing, cloud storage,
  collaboration, job queue, remote compute.
- **No authority on real-world safety.** Validate with independent FEA,
  tolerances, material data, loads, safety factors, codes, and physical testing
  before production use.
- **No warranty.** As-is under license.
- **No telemetry.** Console logs are local; no upload; post-load requests tested
  zero. If forking for production, add your own consent/privacy-compliant
  monitoring.
- **No server secrets.** App has no server; do not put secrets in static bundle.
- **Benchmark numbers are machine-specific.** Compare same problem, commit,
  adapter, limits, browser, iterations; fallback not performance.

### Benchmark limitations in current browser record

- `dof`, `cgIterations`, `solveMs` are `null`; `ms` total app time not pure
  linear solver time; `solveMs` column blank. `CG=` in UI/log is per-iteration,
  not aggregated in `DesignRun`.
- `worstResidual` reported; `fallbackAdapter=false`; machine and browser recorded;
  record commit is app build commit, not necessarily commit that stores record.
- This is one `cantilever-app` browser run, not a sweep; M6 held-out is separate
  CPU reference.

---

## 7. Reproduce

```bash
npm ci
npm test
npm run typecheck
npm run lint
npm run format:check
npm run audit

npm run build
npm run preview

npm run e2e                 # requires Node 22+, Chrome/Edge, WebGPU
npm run e2e -- --iterations=72
CHROME_PATH=/path/to/chrome npm run e2e

# Build + real-browser solve + download/check STL + fallback +
# emit committed machine/commit-stamped benchmark record + regenerate report
npm run e2e:bench

# Existing records only
npm run bench
npm run bench:check

# Full gate
npm run check

# M6 held-out, expensive, once/no tuning
npm run m6:heldout

# App
npm run dev
```

**Commercial use is not granted by PolyForm Noncommercial.** Request a separate
written licence at `kamalsushanta@gmail.com`, subject `Neravox commercial
license`. See `COMMERCIAL.md`, `LICENSE`, `CONTRIBUTING.md`, `CHANGELOG.md`.
