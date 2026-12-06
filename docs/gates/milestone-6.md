# Milestone 6 gates: ship

**Status: EVALUATED 2026-12-05.** G6.1–G6.4 measured and recorded (G6.1 in the
`## Results` section below, G6.2 in `docs/BENCHMARKS.md`, G6.3/G6.4 in
`docs/RESULTS.md`); G6.5 is **not tested** — no printer in this environment, and
the protocol + STLs are delivered in `docs/PHYSICAL.md` and `bench/stl/`. The
2026-12-04 registration text below is preserved as history.

Milestone 5's held-out section says the held-out problems are "registered in
milestone-1.md." **They are not** (checked 2026-12-04): `milestone-1.md` defines
only MBB + cantilever; no bridge/L-bracket/torsion/mounting-plate exists in code
or on disk. The names are registered; the definitions are not. Because nothing
held-out has been run yet, defining concrete parameters now — and committing them
before any run — is legitimate registration, **not** retroactive tuning. The four
definitions in `## Held-out set` were **PROPOSED and needed user sign-off**; no
held-out run is made until they are confirmed. This is called out rather than
silently invented. A dated correction to `milestone-5.md`'s reference is in
`docs/gates/README.md`.

*Historical note:* the user confirmed the definitions on 2026-12-05 ("yes, no
skipping"), after the two internal contradictions were corrected pre-run; see the
amendment log. The words "PROPOSED" above describe the 2026-12-04 state only.

## Results (2026-12-05)

One pass of `npm run m6:heldout`, no per-problem tuning. All four records are in
`bench/results/heldout-*.json`; the provenance common to all is
`{gitSha: 23110f3, device: "CPU", adapterInfo: null, limits: null,
date: 2026-12-05T12:25:49Z}` and the pipeline is the frozen app default
(72 design iterations, β = 1,2,4,8,16,32 at 12/β, f64 PCG tolerance 1e-4,
`cgMaxIterations` 2000, volume tolerance 1e-4).

| Case | Grid | Elements | DOF | CG its | Wall | Compliance | Volume error | Grayness | Watertight | STL volume error |
|---|---|---|---|---|---|---|---|---|---|---|
| H1 bridge | 32×16×8 | 4,096 | 15,045 | 194 | 94.0 s | 1.017896 | 7.74e-7 | 0.488% | yes | −1.23% |
| H2 L-bracket | 32×32×16 | 16,384 | 53,856 | 504 | 1025.3 s | 4.272033 | 6.34e-8 | 0.006% | yes | −0.31% |
| H3 torsion block | 32×16×16 | 8,192 | 27,744 | 274 | 268.7 s | 0.023848 | 2.55e-7 | 0.049% | yes | −0.43% |
| H4 mounting plate | 32×32×8 | 8,192 | 29,295 | 135 | 142.0 s | 1.696655 | 3.91e-7 | 0.098% | yes | −0.81% |

- **G6.1: pass.** Every case ran the shipped pipeline once. PCG converged in every
  design iteration (194/504/274/135 maximum iterations, all below the 2000 cap;
  `optimize3d` throws on a missed tolerance, so `solverConverged: true` is not a
  claim). Volume error ≤ 7.8e-7 on all four. Grayness ≤ 0.49%. All four STLs have
  0 boundary edges, 0 non-manifold edges, 0 duplicate triangles, positive signed
  volume, and an identical re-parsed mesh; enclosed volume is within 1.23% of the
  field volume (G5.5 band is 3%). H2's passive void: 4096 elements, **max
  passive deviation 0**, material-region volume fraction 0.30000008.
- **Honest negative:** the design-change criterion (`change ≤ 0.01`) was **not**
  reached in 72 iterations for any case (`designChangeConverged: false`). That is
  the registered shipped budget, not a convergence claim; the linear solves did
  converge. Recorded rather than hidden.
- **G6.2: pass.** `npm run bench` rewrote `docs/BENCHMARKS.md` from the records;
  `npm run bench:check` passed at M6 close with 5 records valid, 0 problems.
  **Current repo adds an actual-browser `e2e-app` solve record; `npm run
  bench:check` now reports 6 records valid, 0 problems.** Held-out solve rows
  carry device and commit.
- **G6.3: pass.** `npm run build` succeeds; the GitHub Pages workflow deploys
  `dist/`; the headless app check (`npm run e2e`) is recorded in
  `docs/RESULTS.md`.
- **G6.4: pass.** README, ROADMAP, RESULTS and the gate docs are updated to these
  numbers.
- **G6.5: not tested.** No printer; artifacts and protocol delivered. This is the
  registered "otherwise recorded not tested" branch, not a skipped gate.

## Gates

| Gate | Metric | Pass threshold |
|------|--------|----------------|
| G6.1 | One evaluation pass over the held-out set | each problem runs the **shipped** pipeline once; compliance, volume error, grayness, watertightness (G5.5 checks), solver convergence recorded; **no tuning on held-out**; provenance `{gitSha, device, adapterInfo, limits, date}` |
| G6.2 | Benchmark report generated from records | `npm run bench` regenerates `docs/BENCHMARKS.md`; `npm run bench:check` passes; every quoted number traces to a `bench/results/*.json`, no hand edits |
| G6.3 | Public deployment | app builds (`npm run build`); static output is deployable; works in a current Chrome/Edge with WebGPU; no server, no upload; honest no-WebGPU fallback |
| G6.4 | Complete documentation | README + `docs/` (method, design, results, roadmap, gates) current; claims match measured gate results |
| G6.5 | Physical bracket (optional) | *if the printer cooperates*: one optimized bracket + equal-mass baseline, loaded and measured; otherwise recorded **not tested** |

G6.1 is the protected one. **No tuning, no threshold or parameter adjustment,
and no re-running to pick a better result on held-out data.** Running any
held-out problem before this registration is committed invalidates M6 (matches
`milestone-5.md`'s held-out rule). Any change to a `## Held-out set` definition
after seeing a result is a dated amendment with the reason; the original stays
visible.

## Frozen shipped pipeline (no per-problem tuning)

Everything tuned in M1–M5 stays fixed; held-out uses the **app defaults**:
matrix-free hex8, `E=1`, `nu=0.3`, **`Emin=1e-6`** (D11), **`penal=3`**, **`rmin=1.5`**,
`h=1`, **`volfrac=0.3`**, PCG 1e-4 (app `cgMaxIterations=2000`), **M3 GPU
Jacobi-PCG** in the app / f64 CPU reference where stated, density filter,
**Heaviside β-continuation** (M5 registered: β=1,2,4,8,16,32, `iterationsPerBeta`
app default, `move=min(0.2,1/β)`, `relaxation=0.5`, `η=0.5`, volume on projected
field to 1e-4), **marching tetrahedra + binary STL** (G5.5), grid size per the
held-out definition below. No symmetry / passive / multi-load on held-out unless
the definition says so.

## Held-out set — CONFIRMED 2026-12-05, RUN ONCE

> Confirmed by the user on 2026-12-05 with "no skipping" (all gates to be
> addressed). The two internal contradictions below were corrected before any
> run (see Amendments). **Registration preceded execution; one no-tuning pass
> has now been run** (see `## Results`), not retroactive tuning.
>
> *Historical 2026-12-04 wording retained above: at registration nothing
> held-out had been run and no results existed.*

> Full grid is rectangular hex8; geometry carving uses M5 **passive** regions.
> Loads total **1** in the stated direction, distributed on the stated face;
> supports are hard-fixed (all 3 DOFs). `volfrac=0.3` unless noted.

### H1. Bridge (3D)
- **Grid** `nx=32, ny=16, nz=8`, `h=1`.
- **Supports**: bottom face `k=0`, at both ends `i=0` and `i=nx`, **all `j`**, all 3 DOFs fixed.
- **Load**: `-z`, total `1`, distributed over the top deck `k=nz`, middle span `nx/4 ≤ i ≤ 3nx/4`, all `j`.
- **Intent**: supports at ends of the span, downward deck load midspan.

### H2. L-bracket (3D)
- **Grid** `nx=32, ny=32, nz=16`, `h=1`.
- **Geometry**: rectangular grid `[0,nx]×[0,ny]×[0,nz]`; **passive-void** `nx/2 ≤ i ≤ nx`, `ny/2 ≤ j ≤ ny`, all `k` (removes a top-right quadrant in plan); material region is the L.
- **Supports**: fixed `i=0` end (left arm), all `j`, all `k`, all 3 DOFs.
- **Load**: `-z`, total `1`, distributed over the free end of the short arm `i=nx`, `0 ≤ j < ny/2`, top `k=nz` (corrected 2026-12-05; the original `ny/2 ≤ j ≤ ny` lies entirely in the passive void and would load nothing).
- **`volfrac=0.3`** measured against the **material** (L-shaped) region.
- **Intent**: classic L-bracket, clamped long arm, load on short arm.

### H3. Torsion block (3D)
- **Grid** `nx=32, ny=16, nz=16`, `h=1`.
- **Supports**: fixed `i=0` end, all `j`, all `k`, all 3 DOFs.
- **Load**: two equal opposite forces at `i=nx`, total `1`, **torsion about `x`**: `+y`-force on `k=0` half face, `-y`-force on `k=nz` half face (net force 0, net torque about `x` = 1).
- **Intent**: pure torsion, not bending. (Loads are applied as nodal forces; no applied moment primitive.)

### H4. Mounting plate (3D)
- **Grid** `nx=32, ny=32, nz=8`, `h=1`.
- **Supports**: four corner holes; clamp a small `3×3` node patch at each plan corner on the bottom face `k=0`, all 3 DOFs (corrected 2026-12-05; "all `k`" contradicted the `k=0` patch). (No hole geometry carved; corner supports approximate the bolts.)
- **Load**: `-z`, total `1`, distributed over a central patch `nx/2-1 ≤ i ≤ nx/2+1`, `ny/2-1 ≤ j ≤ ny/2+1`, `k=nz`.
- **Intent**: thin plate on four corner bolts, central downward load.
- **`volfrac=0.3`.**

## Notes
- No `multi-load`, `symmetry`, or `passive` applied to held-out unless in the definition above; **H2 uses passive-void** to form the L.
- **`src/fem/problems/*.ts`**: `bridge`, `lBracket`, `torsionBlock`, `mountingPlate` are implemented faithfully; registration was committed before any held-out run. Re-running/tuning to pick a better result is invalid.
- Provenance for every number; recorded dated; failures published.
- **M6 cannot pass on self-claims; "push" is not validation.**

## Amendments
- **2026-12-05 — H2 load face and H4 support extent corrected (before any run).**
  Both were contradictions in the proposed text, found while implementing, and
  fixed **before any held-out solver execution** (so still pre-registration, not
  tuning). (a) H2's original load face `ny/2 ≤ j ≤ ny` is entirely inside the
  passive void (the void removes `i ≥ nx/2` **and** `j ≥ ny/2`), so it carried no
  material; the load face is now the short arm's free end `0 ≤ j < ny/2`. (b) H4
  said "clamp the `3×3` patch on `k=0`, all `k`", which is contradictory; the
  supports are the `3×3` patch on the bottom face `k=0`. Thresholds and all other
  parameters unchanged.
- **2026-12-04 — registration.** Created. Held-out definitions **PROPOSED**;
  `milestone-1.md` does not actually contain them (contradicting `milestone-5.md`'s
  "registered in milestone-1.md"); no held-out run yet. G6.1 mirrors `milestone-5.md`'s
  no-tuning rule. Physical-print gate G6.5 optional per ROADMAP. No thresholds
  changed; M4's G4.1 now passes at 32³/128³ (0.1534/0.1558 after the
  2026-12-06 spectral fix), G4.5 (deferred 2026-12-06) and G3.5 remain known
  gaps and are not M6 gates. M4's G4.3 128³ pair passed on the pre-fix record
  and is being re-measured. M1's G1.2 was closed on 2026-12-06 by an Octave run
  of the pinned listing.
