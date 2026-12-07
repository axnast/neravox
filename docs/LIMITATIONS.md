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
| **G3.5** second GPU | Not run; hardware unavailable | Cross-vendor coverage is limited to the one tested device (AMD RDNA-2) | Run `npm run probe` / `npm run e2e` on a second device when one exists |
| **G6.5** physical print | **Not tested**; no printer in this environment | Watertightness is verified in software; actual printability is not | Protocol + STLs in [`PHYSICAL.md`](PHYSICAL.md) and `bench/stl/` |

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
