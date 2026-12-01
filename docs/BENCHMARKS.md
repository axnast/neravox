# Benchmarks

Every number on this page is generated from a file in [`bench/results/`](../bench/results).
Nothing here is typed by hand, and nothing is quoted from a machine we have not run.

<!-- bench:begin -->
### Device probes

Raw limit records. Anything shipped as a benchmark must be reproducible on
hardware with these limits.

| Captured (UTC) | Adapter | Fallback | Storage binding | 1M-element field | Max grid |
| --- | --- | --- | --- | --- | --- |
| 2026-12-01 08:56 | amd · rdna-2 | no | 2.00 GiB | fits | ≈ 563³ |

### Solves

One row per end-to-end optimization run. Empty until milestone 2.

| Captured (UTC) | Problem | Grid | Elements | CG its | Solve | Total | Device | Commit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _no runs recorded_ | | | | | | | | |
<!-- bench:end -->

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

## How to read it

Two rules keep this honest.

1. **A benchmark is a device plus a commit.** If a row has no adapter and no commit,
   it is a smoke test, not a benchmark.
2. **Fallback adapters are marked.** Software rasterisation (SwiftShader) can pass
   correctness checks and must never be quoted as a performance result.

Cross-device comparisons are only meaningful within a milestone, on the same
problem parameters. Parameters live in the gate documents, not here.
