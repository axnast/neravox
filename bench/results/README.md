# Result records

One JSON file per run. The file name is free-form; the `timestamp` inside is the
source of truth. `npm run bench` reads every `*.json` here and refuses to write the
report if any record is malformed.

Files are committed. They are small, they are the evidence behind
[`docs/BENCHMARKS.md`](../../docs/BENCHMARKS.md), and a benchmark without one does
not exist.

`npm run bench:check` validates more than the shape. It also fails a record
whose values contradict the documented gates: `worstResidual` above 0.5 (the
G5.6 f32 ceiling), a `volumeFraction` that misses its `targetVolumeFraction` by
more than 1e-4, a `volumeFraction` outside `(0, 1)`, or a `rho` above the
smoother gate. Those numbers live in `VALUE_GATES` in `scripts/bench-report.mjs`;
changing one is a decision that needs a dated note in `docs/RESULTS.md`.

## Common fields

| Field | Type | Required | Meaning |
|---|---|---|---|
| `tool` | string | yes | Always `"neravox"`. |
| `schema` | number | yes | Currently `1`. |
| `kind` | string | yes | `"device-probe"` or `"solve"`. |
| `timestamp` | string | yes | ISO 8601, UTC. |

## `device-probe`

Produced by the landing page. Do not hand-edit; download it from the page.

```json
{
  "tool": "neravox",
  "schema": 1,
  "kind": "device-probe",
  "timestamp": "2026-12-01T12:00:00.000Z",
  "userAgent": "…",
  "adapter": { "vendor": "…", "architecture": "…", "device": "…", "description": "…" },
  "isFallbackAdapter": false,
  "features": ["…"],
  "limits": { "maxStorageBufferBindingSize": 2147483648, "…": 0 },
  "capacity": {
    "float32PerBinding": 536870912,
    "approxMaxDof": 536870912,
    "approxMaxElements": 178956970,
    "approxMaxGridSide": 563,
    "millionElementFieldBytes": 12000000,
    "millionElementFieldFits": true
  }
}
```

`capacity.approxMaxGridSide` is the largest cube whose nodal displacement field fits
in a single storage-buffer binding. It is a ceiling, not a promise: the solver also
needs room for two or three more vectors of the same size, and the operator needs a
density field at 4 bytes per element.

## `solve`

One full optimization run. Emitted by the benchmark harness from milestone 2
onward; the fields below are the agreed shape, not yet produced.

| Field | Type | Meaning |
|---|---|---|
| `problem` | string | `"mbb"`, `"cantilever"`, `"bridge"`, … |
| `grid` | string | `"64x32x32"` |
| `elements` | number | Element count. |
| `dof` | number | Free DOF count. |
| `iterations` | number | Design iterations. |
| `cgIterations` | number | Mean CG iterations per solve. |
| `solveMs` | number | Total time in the linear solver. |
| `ms` | number | Total wall time. |
| `volumeFraction` | number | Constraint, after projection. |
| `compliance` | number | Final objective. |
| `adapter` | object | Copied from the matching device probe. |
| `gitSha` | string | Commit the binary was built from. |
| `fallbackAdapter` | boolean | Must be `false` for any published number. |

### Held-out `solve` records

`scripts/m6-heldout.mjs` (G6.1) writes the same shape with a few additions:
`heldOut: true`, `heldOutId` (`H1`–`H4`), `targetVolumeFraction`, `volumeError`,
`grayness`, `passive` (H2 only: element count, max deviation, material volume
fraction), `mesh` (topology, STL byte count, field/enclosed volume and the
volume error), and `provenance` (git sha, device, runtime, date, command, the
frozen pipeline options). The `gitSha`, `adapter` and `timestamp` are usable by
`npm run bench` without special-casing.

### Actual-browser `solve` records

`scripts/e2e-bench.mjs` (`npm run e2e:bench`) runs `scripts/e2e-app.mjs`
against the real shipped app in headless Chrome/Edge and writes `kind: "solve"`
with `source: "actual-browser-app"`, `e2e: true`, `gate: "G5.6"`,
`problem: "cantilever-app"`, `path`, `ms`, `optimizerMs`, `wallMsInsideApp`,
`compliance`, `volumeFraction`, `grayness`, `worstResidual`, mesh/STL stats,
`zeroPostLoadRequests`, `cpuFallback`, `fallbackAdapter`, `adapter`, `gitSha`,
and `provenance`. `machine` records hostname/platform/arch/OS/Node/CPU/memory;
`provenance` records commit + `commitTime`, branch, remote, `dirty`,
`appBuildCommit`, `command`, `browser`, `userAgent`, `limits`, `features`,
`recordGeneratedAt`. Optional unavailable fields such as `dof`, `cgIterations`
or `solveMs` are `null`, not `0`. The `gitSha` is the app build commit, which
may differ from the later commit that stores the record.
