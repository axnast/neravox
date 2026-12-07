# Multigrid gate records

Raw output of `npm run mg:bench` (G4.1-G4.4). These are kept separate from
[`bench/results/`](../results/) because they are not `device-probe` or `solve`
records; `npm run bench:check` deliberately does not validate this directory.

Each file is a JSON array with one object per emitted measurement. Every object
carries `gitSha` and `dirty`; the gate objects add their own fields
(`gate`, `n`, `rho`, `pcgMgIters`, `pcgMgRes`, `converged`, timings, ...).
`G4.3-pair` is the registered 32^3 -> large-grid comparison. The
`msPerVcycle` field times warmed-up `mg.vcycle` calls only; `setupMs`,
`convergenceMs` and `pcgMs` are separate.

## 2026-12-07 re-measurement (post-fix)

After the Chebyshev spectral fix (`3428026`), the M4 gates were re-measured. The
first run was killed by a 10 h harness timeout after five records; the tail run
completed the rest. Both ran on a clean tracked tree.

- [`2026-12-06T06-10-37Z-3428026.json`](2026-12-06T06-10-37Z-3428026.json) -
  commit `3428026`, partial (G4.1 x2, G4.2 x2, G4.3@32).
- [`2026-12-07T06-46-45Z-3e788d3.json`](2026-12-07T06-46-45Z-3e788d3.json) -
  commit `3e788d3` (`mg-bench --only=G4.3,G4.4`; `3e788d3` only adds verbose
  logging over `3428026`): G4.3@32 (baseline), G4.3@128, G4.3-pair, G4.4.

A separate parallel `--only=G4.4` run produced the same record
(`mgIters=17`, `solRel=1.528e-7`) and is not duplicated here.

### Result

- G4.1 32³ / 128³: `rho=0.1534` / `0.1558` (gates <= 0.20 / <= 0.25) - **pass**,
  factors within 1.6%.
- G4.2 16³ / 32³: `rho=0.4571` / `0.2446` (gate <= 0.50) - pass.
- G4.3: 16 iterations at 32³, 17 at 128³, **growth 1.0625** (gate <= 1.5x),
  17 <= 20, both converged - **pass**.
- G4.4: MG 17 iterations vs Jacobi 971 at 64³, `solRel=1.528e-7` (gate < 1e-5) -
  **pass**.

These supersede the 2026-12-06 record below for every gate it measured.

## 2026-12-06 run (pre-fix, superseded)

- File: [`2026-12-06T08-04-42Z-365e3a0.json`](2026-12-06T08-04-42Z-365e3a0.json)
- Commit: `365e3a00fc1abb7a2657bb72129d6441a6729418`
- Command: `npm run mg:bench -- --n 128`
- Host: CPU f64 reference (Node, single thread)
- Records: 8 (G4.1 x2, G4.2 x2, G4.3 x2, G4.3-pair, G4.4)
- Wall time: about 7.5 h (the 128^3 G4.1 leg alone is about 2.8 h of measured
  setup + convergence + PCG, plus 20 timed V-cycles)

The record says `"dirty": true`. That is a false positive from the harness that
produced it: `mg-bench` counted **untracked** files under `bench/`, not tracked
source edits. The tracked tree was clean at `365e3a0`
(`git status --porcelain -uno` was empty before and after the run). The harness
now uses `git status --porcelain --untracked-files=no`, so future records mark
only tracked modifications as dirty.

### Result

- G4.1 32^3: `rho=0.1512` (gate <= 0.20) - pass.
- G4.1 128^3: `rho=0.6155` (gate <= 0.25) - **not met**. The standalone V-cycle
  degrades with the two extra levels. The gate also asks for the two factors to
  be within 25%; they are not.
- G4.2 16^3 / 32^3: `rho=0.4556` / `0.2439` (gate <= 0.50) - pass.
- G4.3 pair: 15 iterations at 32^3, 16 at 128^3, growth `1.0667` (gate <= 1.5x),
  both `converged: true`, final residuals `5.22e-7` / `4.69e-7` (gate 1e-6) -
  pass.
- G4.4: MG 15 iterations vs Jacobi 971 at 64^3, `solRel=2.945e-7`
  (gate < 1e-5) - pass.

The deliverable is the PCG-MG preconditioner, which passes G4.3/G4.4 at 128^3.
G4.1 is the standalone V-cycle diagnostic; its 128^3 failure is recorded rather
than hidden. See [`docs/RESULTS.md`](../../docs/RESULTS.md) and
[`docs/gates/milestone-4.md`](../../docs/gates/milestone-4.md).

### 64^3 standalone probe (exploratory, not in the record)

*Resolved 2026-12-07: with the spectral fix the 64^3 probe ratio is 0.155 (was
3.14; see `docs/RESULTS.md`). The paragraph below is the pre-fix finding.*

The standalone V-cycle also diverges at 64^3 (6 levels): `rho=3.1418`, residual
2.26e-3 -> 1.44e6 over 20 cycles. A random RHS reproduces the same 3.142 ratio,
so it is intrinsic to the cycle rather than the cantilever load. The
coarse-fixed-boundary fix changes `maxFixed` from 1.7e-6 to 0 but leaves the
ratio unchanged, so the divergence is pre-existing. PCG-MG still passes G4.4 at
64^3 (15 iterations, `solRel=2.945e-7`). This is why the docs do not claim a
symmetric/PD preconditioner or a mesh-independent standalone cycle.

## Capturing a new run

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outDir = "bench\mg\$stamp"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$raw = @(
  npm run mg:bench -- --n 128 2>&1 |
    Tee-Object -FilePath (Join-Path $outDir 'mg128.log')
)

$json = $raw |
  ForEach-Object { $_.ToString() } |
  Where-Object { $_ -match '^\s*\{.*\}\s*$' }

@($json | ConvertFrom-Json) |
  ConvertTo-Json -Depth 20 |
  ForEach-Object { [System.IO.File]::WriteAllText((Join-Path $outDir 'mg128.result.json'), $_) }
```

`Set-Content -Encoding UTF8` on Windows PowerShell 5.1 writes a BOM, which makes
the file invalid JSON for strict parsers; `File.WriteAllText` writes UTF-8 with no
BOM. `mg128.log` is ignored by `.gitignore` (`*.log`); commit only the
`*.result.json` evidence file. The result file has no `timestamp` field of its
own, so the filename records when the run finished.
