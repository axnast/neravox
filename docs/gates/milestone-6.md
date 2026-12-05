# Milestone 6 gates: ship

**Status: REGISTERED** 2026-12-04. Written **before** any M6 code and **before
any held-out problem is run.** M4/M5 closed; shipped feature set known.

Milestone 5's held-out section says the held-out problems are "registered in
milestone-1.md." **They are not** (checked 2026-12-04): `milestone-1.md` defines
only MBB + cantilever; no bridge/L-bracket/torsion/mounting-plate exists in code
or on disk. The names are registered; the definitions are not. Because nothing
held-out has been run yet, defining concrete parameters now — and committing them
before any run — is legitimate registration, **not** retroactive tuning. The four
definitions in `## Held-out set` are **PROPOSED and need user sign-off**; no
held-out run is made until they are confirmed. This is called out rather than
silently invented. A dated correction to `milestone-5.md`'s reference is in
`docs/gates/README.md`.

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

## Held-out set — CONFIRMED 2026-12-05, NOT YET RUN

> Confirmed by the user on 2026-12-05 with "no skipping" (all gates to be
> addressed). The two internal contradictions below were corrected before any
> run (see Amendments). No held-out solver execution has happened at the time
> this line was written.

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
- **`src/fem/problems/*.ts`**: to be added (`bridge`, `lBracket`, `torsionBlock`, `mountingPlate`) faithfully from the definitions above; **no code runs held-out before this doc is committed.**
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
  changed; M4's 128³ G4.1/G4.3-over-budget, G4.5, G3.5, G1.2 remain known open
  items and are not M6 gates.
