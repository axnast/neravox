# Known limitations

Every item below is a real gap that this project has **not** closed. Nothing
here is hidden behind a green gate: each row names the impact, the workaround
the shipped product actually uses, and where the raw evidence lives. Gate
definitions and dated amendments live in [`gates/`](gates/); measurements live
in [`RESULTS.md`](RESULTS.md).

| ID | What is not met | Impact | Workaround / evidence |
|----|-----------------|--------|------------------------|
| **G4.1** standalone V-cycle | `32³` ρ=0.1512 (pass); `128³` ρ=0.6155, **not met** (gate ≤ 0.25); `64³` **diverges** (ρ≈3.14) | The standalone V-cycle is a *diagnostic*. It is not the shipped solver and must not be advertised as mesh-independent. | PCG-MG (G4.3, G4.4) is the deliverable and passes. Raw: [`bench/mg/`](../bench/mg/) |
| **V-cycle symmetry / SPD** | Not proven; the A-inner-product test did not pass at the tested tolerance | PCG-MG convergence is **empirical**, not guaranteed by CG theory | No symmetric or SPD preconditioner is claimed anywhere in these docs. See [`METHOD.md`](METHOD.md) |
| **G4.5** GPU hierarchy | Deferred, out of scope | No GPU multigrid. The app runs GPU Jacobi-PCG; the CPU hierarchy is validated in `src/solver` only | Deliberate scope choice; see [`gates/milestone-4.md`](gates/milestone-4.md) |
| **G3.5** second GPU | Not run; hardware unavailable | Cross-vendor coverage is limited to the one tested device (AMD RDNA-2) | Run `npm run probe` / `npm run e2e` on a second device when one exists |
| **G6.5** physical print | **Not tested**; no printer in this environment | Watertightness is verified in software; actual printability is not | Protocol + STLs in [`PHYSICAL.md`](PHYSICAL.md) and `bench/stl/` |

## Detail

### G4.1 — the standalone V-cycle is not a convergent solver at every grid

Measured with the registered 20-cycle `convergenceFactor` (`scripts/mg-bench.mjs`),
which applies the V-cycle as a stationary solver and reports the mean residual
ratio over cycles 5–20:

- `32³`: ρ = 0.1512 (8 samples, 5 levels) — pass, gate ≤ 0.20.
- `128³`: ρ = 0.6155 (16 samples, 7 levels) — **not met**, gate ≤ 0.25. The gate
  also asks the two factors to be within 25% of each other; they are not.
- `64³`: ρ = **3.1418** — the residual *grows*, 2.26e-3 → 1.44e6 over 20 cycles.
  A random right-hand side reproduces the same 3.142 growth, so this is a
  property of the cycle itself, not of the cantilever load.

What this does and does not mean:

- It does **not** affect the shipped product. The app runs GPU Jacobi-PCG.
- It does **not** invalidate G4.3/G4.4, which measure the *preconditioned*
  PCG solve (15→16 iterations across `32³`→`128³`; MG 15 vs Jacobi 971 at
  `64³`), and pass.
- It does mean no claim of a mesh-independent or symmetric standalone cycle is
  made.

### G4.1 provenance — the boundary fix does not change these numbers

The 2026-12-06 record was taken at `365e3a0`, *before* the coarse-fixed-boundary
fix. That fix masks the restricted coarse residual and coarse solution on
Dirichlet nodes; it changes `maxFixed` from 1.7e-6 to 0 at `64³` and leaves the
convergence sequence byte-identical (pre-fix and post-fix runs agree to the
printed precision). So the measured factors are not stale relative to `main`,
and no 7.5 h re-run is required for provenance.

### G6.5 — physical print

Registered as optional in [`gates/milestone-6.md`](gates/milestone-6.md), so
"not tested" is a recorded result, not a skipped gate. Protocol, acceptance
table and STLs are delivered; a slicer-independent manufacturability pre-check
is recorded in [`PHYSICAL.md`](PHYSICAL.md).

## What "done" looks like for each

| ID | Path to closing or permanently amending it |
|----|---------------------------------------------|
| G4.1 | Root-cause the `64³` instability and re-measure, **or** formally record G4.1 as diagnostic-only with G4.3/G4.4 as the deliverable gates |
| Symmetry | A passing V-cycle symmetry test, **or** permanently drop the claim (currently dropped) |
| G4.5 | Implement a WebGPU prolong/restrict/smooth/coarse kernel set |
| G3.5 | Run the probe + e2e on a second GPU vendor |
| G6.5 | Print the bracket and fill in the `PHYSICAL.md` acceptance table |
