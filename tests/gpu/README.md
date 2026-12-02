# GPU parity tests

These tests need a real WebGPU browser, so they run locally rather than in CI.

```bash
npm run gpu:test                 # headless Chrome, AMD/other discrete GPU
CHROME_PATH=/path/to/edge npm run gpu:test
```

`scripts/gpu-test.mjs` starts the Vite dev server, launches Chromium with a
throwaway profile and `--enable-unsafe-webgpu`, loads `gpu-test.html`, and reads
`globalThis.__gpuResult` over CDP. Nothing is installed into the browser profile.
It prints the JSON result and exits non-zero if a gate fails or if WebGPU
validation errors were reported.

`tests/gpu/main.ts` checks, in order:

1. **G3.1** — GPU `K·u` against the f64 CPU operator on a 4×3×3 grid.
2. **G3.4** — matvec wall time at 64³, including upload and readback (measured
   before the long solves so clocks are not perturbed).
3. **G3.2** — device-side PCG against the CPU PCG on the same matrix.
4. **G3.3** — a full 20-iteration 16×8×8 SIMP design on both paths.
5. **G3.5** — a second *real* adapter requested with `powerPreference: low-power`.
   If the machine exposes only one GPU, the result reports `"second": null` and
   the gate stays open; a software adapter is never substituted.

WebGPU validation errors are collected via `uncapturederror` and printed by the
script. An unused `@binding` is stripped from an `auto` pipeline layout, so
bind groups must be created from the exact pipeline that consumes them — the
first implementation of the PCG kernels failed on precisely this.
