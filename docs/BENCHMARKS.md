# Benchmarks

Every number on this page is generated from a file in [`bench/results/`](../bench/results).
Nothing here is typed by hand, and nothing is quoted from a machine we have not run.

<!-- bench:begin -->
### Device probes

Raw limit records. Anything shipped as a benchmark must be reproducible on
hardware with these limits.

| Captured (UTC) | Adapter | Fallback | Storage binding | 1M-element solve | Resident | Max grid |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 08:56 | amd · rdna-2 | no | 2.00 GiB | fits | *(pre-0.3.0 model)* | recompute with 0.3.0 |

### Solves

One row per end-to-end optimization run, including the M6 held-out pass.

| Captured (UTC) | Problem | Grid | Elements | CG its | Solve | Total | Device | Commit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-05 12:25 | bridge | 32x16x8 | 4,096 | 194 | — | 94.0 s | CPU f64 reference (Node) | `23110f3` |
| 2026-12-05 12:25 | l-bracket | 32x32x16 | 16,384 | 504 | — | 1025.3 s | CPU f64 reference (Node) | `23110f3` |
| 2026-12-05 12:25 | mounting-plate | 32x32x8 | 8,192 | 135 | — | 142.0 s | CPU f64 reference (Node) | `23110f3` |
| 2026-12-05 12:25 | torsion-block | 32x16x16 | 8,192 | 274 | — | 268.7 s | CPU f64 reference (Node) | `23110f3` |
| 2026-12-05 14:32 | cantilever-app | 32x16x16 | 8,192 | — | — | 131.5 s | amd | `7f11403` |
<!-- bench:end -->

### Timing boundaries are not inconsistent data

Several browser numbers in `docs/RESULTS.md` are **separate runs**:

- `138.9 s` — earlier M5 G5.6 wall time in tab.
- `96.7 s` — M6 `npm run e2e` `report.run.wallMs`.
- **`131.5 s` / `ms=131,540`** — `npm run e2e:bench`, total `wallMs` around
  `__neravox.run()`; `optimizerMs=131,329.1 ms`; `solveMs=null`.
- Held-out CPU `ms` is CPU reference total, not browser WebGPU.

Different commands, machines, boundaries and dates explain the difference; it is
not contradictory data. Use same command + commit + adapter + machine + boundary
for comparisons.

## What gets recorded

A result file is a JSON object with `tool: "neravox"`, `schema: 1`, a `kind`, and an ISO
`timestamp`. Two kinds exist:

- **`device-probe`** — adapter identity, every limit that bounds the solver, and the
  derived capacity figures. Produced by the device probe on the landing page.
- **`solve`** — one end-to-end optimization run: problem, grid, element count, CG
  iterations, solve time, total time, device, and git commit.

The full schema is in [`bench/results/README.md`](../bench/results/README.md).

## How to add a run

```bash
npm run dev            # open the printed URL, then "Download report JSON"
# move the file into bench/results/
npm run bench          # rewrites the tables above
```

For headless capture (Chrome or Edge installed):

```bash
npm run build && npm run probe
```

`npm run probe` is best-effort: some machines expose no WebGPU adapter in headless
mode. An interactive capture is authoritative; the headless path is convenience.

### Actual browser application solve

```bash
npm run e2e:bench
```

Builds the real app, drives it in headless Chrome/Edge, runs the shipped
`32x16x16` cantilever for 72 iterations on WebGPU, downloads and independently
re-checks STL, verifies no post-load requests and CPU fallback, then writes a
**machine-and-commit-stamped `kind:"solve"` record** to `bench/results/` and
regenerates this report. Requires Node 22+, Chrome/Edge, WebGPU; `CHROME_PATH`
can point to a browser. `fallbackAdapter`/`isFallbackAdapter` is recorded;
fallback/software runs are not performance claims.

## How to read it

Two rules keep this honest.

1. **A benchmark is a device plus a commit.** If a row has no adapter and no commit,
   it is a smoke test, not a benchmark.
2. **Fallback adapters are marked.** Software rasterisation (SwiftShader) can pass
   correctness checks and must never be quoted as a performance result.

Cross-device comparisons are only meaningful within a milestone, on the same
problem parameters. Parameters live in the gate documents, not here.
