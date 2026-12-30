# Known limitations

Every item below is a real gap that this project has **not** closed. Nothing
here is hidden behind a green gate: each row names the impact, the workaround
the shipped product actually uses, and where the raw evidence lives. Gate
definitions and dated amendments live in [`gates/`](gates/); measurements live
in [`RESULTS.md`](RESULTS.md).

| ID | What is not met | Impact | Workaround / evidence |
|----|-----------------|--------|------------------------|
| **V-cycle symmetry / SPD** | Not proven; measured ~1% Euclidean / ~5% A-inner asymmetry at 8³ | PCG-MG convergence is **empirical**, not guaranteed by CG theory | No symmetric or SPD preconditioner is claimed anywhere in these docs. See [`METHOD.md`](METHOD.md) |
| **G4.5** GPU hierarchy | Deferred, out of scope | No GPU multigrid. The app runs GPU Jacobi-PCG; the CPU hierarchy is validated in `src/solver` only | Deliberate scope choice; see [`gates/milestone-4.md`](gates/milestone-4.md) |
| **G3.5** second GPU | Not run; hardware unavailable | Cross-vendor coverage is limited to the one tested device (AMD RDNA-2) | Run `npm run probe` / `npm run e2e` on a second device when one exists. SwiftShader runs the parity gates in CI (D1, 2026-12-30) but is a software adapter and does not close G3.5 |
| **G6.5** physical print | **Not tested**; no printer in this environment | Watertightness is verified in software; actual printability is not | Protocol + STLs in [`PHYSICAL.md`](PHYSICAL.md) and `bench/stl/` |
| **G6.1 held-out provenance** | Records are attributed to commit `23110f3`; the 0.3.0 re-measurement has not been run since the numerics changes | The held-out numbers describe the 0.2.0 pipeline, not necessarily 0.3.0 | Symmetry and MG are off in held-out, so the trajectory should be unchanged; re-run `npm run m6:heldout` at 0.3.0 and record a dated amendment |
| **Capacity model** | Corrected 2026-12-30 (0.3.0): the 0.2.0 model under-counted the working set (12 B/element vs the real 380 B/element and a 96 B/element largest buffer) | The old `178.9M elements` figure was wrong; grids the device cannot hold were offered in the UI | Fixed: `deriveCapacity` now derives from the shipped buffers, `gridFit()` refuses grids that do not fit, drift-guard test in `tests/unit/device.test.ts`; D13 amended in [`DESIGN.md`](DESIGN.md) |

## Detail

### V-cycle symmetry / SPD

The V-cycle preconditioner is not symmetric. An 8³ numerical probe measures about
1% relative asymmetry in the Euclidean inner product and about 5% in the A-inner
product; the attempted A-inner-product symmetry test did not pass either. The
coarse-grid correction alone is symmetric to 1e-15, so the asymmetry comes from
using the same non-symmetric Richardson smoother before and after it (post is not
preᵀ). PCG-MG convergence (`G4.3`/`G4.4`) is therefore empirical evidence, not a
theorem-backed guarantee. A symmetric variant - an adjoint post-smoother, at the
same matvec cost - is future work and would require a full M4 re-benchmark.

### G6.5 — physical print

Registered as optional in [`gates/milestone-6.md`](gates/milestone-6.md), so
"not tested" is a recorded result, not a skipped gate. Protocol, acceptance
table and STLs are delivered; a slicer-independent manufacturability pre-check
is recorded in [`PHYSICAL.md`](PHYSICAL.md).

## What "done" looks like for each

| ID | Path to closing or permanently amending it |
|----|---------------------------------------------|
| Symmetry | A passing V-cycle symmetry test, **or** permanently drop the claim (currently dropped) |
| G4.5 | Implement a WebGPU prolong/restrict/smooth/coarse kernel set |
| G3.5 | Run the probe + e2e on a second GPU vendor |
| G6.5 | Print the bracket and fill in the `PHYSICAL.md` acceptance table |
| G6.1 | Re-run `npm run m6:heldout` at 0.3.0; if the records match, a dated note in `gates/milestone-6.md` |
| Capacity | Closed 2026-12-30; no further work |
