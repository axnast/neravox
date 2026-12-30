# Design notes

Working log. Decisions with a reason, recorded when they are made. If a decision is
reversed, it gets a new entry with the date and the reason — the old one stays.

## Locked decisions

**D1 — `f32` device fields, `f64` CPU reference.** WebGPU has no `f64`. The CPU path
exists to generate golden data and to check the GPU path, so it stays in double. One
`RealVec = Float32Array | Float64Array` alias keeps the two honest about which is
which.

**D2 — Node-major DOF layout, x-fastest nodes and elements.** `u[3·node + c]`.
Matches `src/core/grid.ts`. Every kernel, golden file and JSON record assumes it; it
is not a refactoring candidate.

**D3 — Boundary conditions by masking, not compaction.** Fixed DOFs keep their slot
and get `y[d] = u[d]`, `b[d] = 0`. A few percent of wasted work, in exchange for
gathers that stay index arithmetic. Revisit only with a profile in hand.

**D4 — The 2D path shares the optimizer.** Milestone 1 validates `filter.ts`,
`oc.ts` and the CG driver, not a separate toy. Only the element and the dimension
are 2D-specific. This is what makes it an anchor rather than a detour.

**D5 — The optimizer is an async generator with an `AbortSignal`.** The UI, the
benchmark harness and the tests consume the same driver, and a 128³ run stays
cancellable. Retrofitting this later touches every loop.
*(Amended 2026-12-30, 0.2.0: the `AbortSignal` is shipped and polled at design
iteration boundaries and PCG chunk boundaries; the async-generator half is not.
`optimize3d` stays synchronous and the CPU fallback would need a worker to stop
mid-solve anyway. A generator refactor is not on the 0.2.0 roadmap.)*

**D6 — Symmetry is an index map over the design vector.** Reduced variables expand
to the full field; sensitivities collapse back by summing mirrored entries. Post-hoc
mirroring of a finished design is not equivalent and hides constraint violations
until the last iteration.

**D7 — Multi-load is in the data model from the start.** `loadCases: LoadCase[]`,
objective `Σ wₖ fₖᵀuₖ`. v1's UI exposes one case; the solver does not need to know.

**D8 — No Rust/WASM.** The `f64` TypeScript path under Node is the reference and the
golden generator. A second toolchain would add build complexity and buy no gate we
have written. Explicit non-goal for v1.

**D9 — No UI framework.** Plain TypeScript panels. The interface is a
form and an orbit camera; a framework is bundle weight and version churn.
*(Amended 2026-12-04: the viewer is a canvas rasteriser, not a Three.js scene.
The surface is drawn straight from the extracted geometry, so the app ships 65 kB
of JS with no runtime dependency. The no-framework part is unchanged.)*

**D10 — Benchmarks are documents with provenance.** A record carries the adapter,
the limits, the commit and the timestamp, and the docs are generated from records.
A number that cannot be traced to a file is not quoted.

**D11 — `E_min = 1e-6` for v1.** Keeps the stiffness contrast inside what f32 can
resolve without a second precision path. The escalation order (true residual →
compensated dot products → defect correction) is written down in METHOD §7 before
it is needed, so precision work is a decision rather than a surprise.

**D12 — Element-parity matvec, 8 dispatches.** Elements of the same `(i&1,j&1,k&1)`
class share no nodes, so writes are conflict-free, the result is deterministic, and
no atomics are needed. Class 0 stores, classes 1–7 accumulate.

**D12a — Gather matvec replaced the parity scatter (2026-12-02).** The parity
design needed ten dispatches and measured only ~12× at 32³. The shipped gather
form - one dispatch writes per-element partials, a second reduces over an
incident-element table - uses two dispatches, needs no colouring, and agrees
with the CPU to `4.7e-9`. D12 above is kept as the original record.

**D13 — Budget by buffer count, not bytes.** The first real probe (AMD RDNA-2,
2026-12-01) reports 2 GiB per binding but only **8 storage buffers per shader stage
and 4 bind groups**. A CG step wants `u`, `r`, `p`, `q`, `diag` in one stage, and a
V-cycle adds more. Kernel design is therefore constrained by binding slots, not by
memory: pack scratch vectors into larger buffers rather than adding bindings, and
keep total resident memory under the per-device binding size so a single allocation
never has to be split.

*Amended 2026-12-30 (0.3.0): the last clause was wrong and the code that
implemented it was wronger.* The 0.2.0 capacity model divided `maxStorageBuffer-
BindingSize` by a single 12-byte nodal field and reported **178.9M elements** on
this device. The shipped kernels allocate 96 B per element for the gather scratch
(`partial`) and 96 B for `edof`; a whole CG step keeps **380 B per element**
resident (`residentBytesPerElement()`). So on RDNA-2 the largest *single* buffer
fits at 22.4M elements, and memory - not slot count - is what a real run hits
first at that size, even though 8 slots are plentiful for 6 fields. Slot count
still binds the *kernel design* (pack, do not add bindings), exactly as written
above; it just does not bind the *element budget* on this hardware. `Capacity` now
reports `residentBytesPerElement`, `largestBufferBytesPerElement` and
`millionElementSolveBytes` rather than a byte ceiling divided by 12, and
`tests/unit/device.test.ts` fails if those constants drift from the buffers the
GPU code allocates.

## Open questions

- **Multigrid transfer for high contrast.** Current coarse operator is matrix-free
  Galerkin `A_c = R A_f P`, `R = Pᵀ/8`, `P=8Rᵀ`, not rediscretised coarse
  stiffness. G4.2 passed 2026-12-04 after corrected density restriction order;
  Chebyshev-4 + optional `coarseIters=40` are shipped. Smoothed prolongation was
  measured and rejected for full V-cycles. Remaining recorded limitations are
  the high-contrast standalone factor and the unproven V-cycle symmetry; the GPU
  hierarchy (G4.5) is deferred 2026-12-06.
- **Headless WebGPU in CI.** One day at milestone 3 to try Chrome + SwiftShader under
  Playwright. If it works, the parity tests gate every PR; if not, they run locally
  and the device report goes into the record. *(Resolved 2026-12-30: it works.
  `NERAVOX_SOFTWARE_GPU=1 npm run gpu:test` drives Chrome's `--use-angle=swiftshader`
  adapter and passes the registered parity gates unchanged: G3.1 matvec
  relative 4.7e-9, G3.2 solution relative 1.6e-6 with residual 5.9e-6, G3.3
  compliance relative 1.0e-5 with 100% solid/void agreement. It is a smoke
  gate, not a benchmark: G3.4 timing is skipped because an emulator measures
  itself, and it does not close G3.5. CI runs it as its own `gpu-parity` job.)*
- **Isosurface resolution during iteration.** Half-resolution previews every 5
  iterations versus a full surface only on demand. Decided by measured UI frame
  time at milestone 5. *(Resolved 2026-12-04: the surface is extracted once, when
  the run ends, because extracting a 32×16×16 surface takes a fraction of a
  second and the viewer only needs the final design. No preview during
  iteration.)*

## Resolved

- *CPU reference in TypeScript only, or Rust/WASM as well?* TypeScript only (D8).
- *float32 CG at high contrast: raise `E_min`, multigrid, or defect correction?* All
  three, in that order, with the thresholds written down (D11).
- *Storage-buffer limits vs target resolution?* Measured per device by the probe, and
  reported to the user as the maximum cube that fits. No hard-coded assumption.
