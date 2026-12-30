# Known limitations

Every item below is a real gap that this project has **not** closed. Nothing
here is hidden behind a green gate: each row names the impact, the workaround
the shipped product actually uses, and where the raw evidence lives. Gate
definitions and dated amendments live in [`gates/`](gates/); measurements live
in [`RESULTS.md`](RESULTS.md).

| ID | What is not met | Impact | Workaround / evidence |
|----|-----------------|--------|------------------------|
| **G4.5** GPU hierarchy | Deferred, out of scope | No GPU multigrid. The app runs GPU Jacobi-PCG; the CPU hierarchy is validated in `src/solver` only | Deliberate scope choice; see [`gates/milestone-4.md`](gates/milestone-4.md) |
| **G3.5** second GPU | Not run; hardware unavailable | Cross-vendor coverage is limited to the one tested device (AMD RDNA-2) | Run `npm run probe` / `npm run e2e` on a second device when one exists. SwiftShader runs the parity gates in CI (D1, 2026-12-30) but is a software adapter and does not close G3.5 |
| **G6.5** physical print | **Not tested**; no printer in this environment | Watertightness is verified in software; actual printability is not | Protocol + STLs in [`PHYSICAL.md`](PHYSICAL.md) and `bench/stl/` |
| **G6.1 held-out provenance** | Records are attributed to commit `23110f3`; the 0.3.0 re-measurement has not been run since the numerics changes | The held-out numbers describe the 0.2.0 pipeline, not necessarily 0.3.0 | Symmetry and MG are off in held-out, so the trajectory should be unchanged; re-run `npm run m6:heldout` at 0.3.0 and record a dated amendment |
| **Capacity model** | Corrected 2026-12-30 (0.3.0): the 0.2.0 model under-counted the working set (12 B/element vs the real 380 B/element and a 96 B/element largest buffer) | The old `178.9M elements` figure was wrong; grids the device cannot hold were offered in the UI | Fixed: `deriveCapacity` now derives from the shipped buffers, `gridFit()` refuses grids that do not fit, drift-guard test in `tests/unit/device.test.ts`; D13 amended in [`DESIGN.md`](DESIGN.md) |

## Detail

### V-cycle symmetry / SPD — closed 2026-12-31

The 0.2.0 row said the V-cycle preconditioner was asymmetric (~1% Euclidean,
~5% A-inner at 8³) and dropped any SPD claim. The probe was the problem: it
evaluated `<M u, v>` with random vectors that were non-zero on fixed DOFs, where
K is the identity but the smoother damps. PCG residuals are zero on fixed DOFs,
so the shipped solves were unaffected; on the free block the cycle was already
symmetric to 5.6e-11 (A-inner, 8³). `MultigridHierarchy.apply` now zeroes fixed
entries before the cycle and restores `out[d] = r[d]` after it, so M is the
identity on fixed rows and symmetric on the whole space (4.6e-15 at 8³).
Measured 2026-12-31: free-block matrix symmetry 7e-16 at 4³ / 8e-17 at 8³
(uniform and noisy density), positive definite on the free block; test
`tests/unit/multigrid/symmetry.test.ts`. Dated amendment in
[`gates/milestone-4.md`](gates/milestone-4.md). No threshold changed.

### G6.5 — physical print

Registered as optional in [`gates/milestone-6.md`](gates/milestone-6.md), so
"not tested" is a recorded result, not a skipped gate. Protocol, acceptance
table and STLs are delivered; a slicer-independent manufacturability pre-check
is recorded in [`PHYSICAL.md`](PHYSICAL.md).

## What "done" looks like for each

| ID | Path to closing or permanently amending it |
|----|---------------------------------------------|
| Symmetry | Closed 2026-12-31: `apply` restores fixed identity rows; free-block and full-space symmetry to round-off (`tests/unit/multigrid/symmetry.test.ts`) |
| G4.5 | Implement a WebGPU prolong/restrict/smooth/coarse kernel set |
| G3.5 | Run the probe + e2e on a second GPU vendor |
| G6.5 | Print the bracket and fill in the `PHYSICAL.md` acceptance table |
| G6.1 | Re-run `npm run m6:heldout` at 0.3.0; if the records match, a dated note in `gates/milestone-6.md` |
| Capacity | Closed 2026-12-30; no further work |
