# Result records

One JSON file per run. The file name is free-form; the `timestamp` inside is the
source of truth. `npm run bench` reads every `*.json` here and refuses to write the
report if any record is malformed.

Files are committed. They are small, they are the evidence behind
[`docs/BENCHMARKS.md`](../../docs/BENCHMARKS.md), and a benchmark without one does
not exist.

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
