# Validation gates

Every milestone is judged by gates written **before** the code they judge.

## Rules

1. **Registered before running.** The gate document is committed before the code is
   first executed against it. `Status: UNREGISTERED` means exactly that — the
   milestone cannot pass until the thresholds exist on disk.
2. **Amendments are dated.** Changing a threshold after seeing a result is allowed
   but goes in the document's amendment log with the date and the reason. The old
   value stays visible. Silent edits are the failure mode this whole directory
   exists to prevent.
3. **Dev set / held-out set.** Parameters are tuned on the dev problems (2D MBB,
   cantilever). The held-out problems (bridge, L-bracket, torsion block, mounting
   plate) are defined in the milestone-6 document - milestone-1 and -5 only name
   the set - and are not executed until milestone 6.
4. **Measured, not estimated.** A gate that says "within 1e-6" needs a number that
   came from a run, with the command and the device recorded.
5. **Failures are published.** A failed gate is a result. It goes in the amendment
   log and, if it survives into the release, in the README status.

## Gates by milestone

| Milestone | Document | State |
|---|---|---|
| 0 | [milestone-0.md](milestone-0.md) | **passed** |
| 1 | [milestone-1.md](milestone-1.md) | **passed** — G1.2 closed 2026-12-06 against the pinned listing under Octave |
| 2 | [milestone-2.md](milestone-2.md) | **passed** |
| 3 | [milestone-3.md](milestone-3.md) | passed except G3.5 (second GPU unavailable) |
| 4 | [milestone-4.md](milestone-4.md) | closed — **G4.1 passes at 32³ (0.1534) and 128³ (0.1558)** after the 2026-12-06 spectral fix; G4.2 pass (amended); G4.3 pair 16→17 (growth 1.0625), G4.4 `solRel=1.528e-7`; G4.5 deferred (amended) |
| 5 | [milestone-5.md](milestone-5.md) | closed — all six gates measured; G5.1/G5.5/G5.6 with dated amendments |
| 6 | [milestone-6.md](milestone-6.md) | evaluated 2026-12-05 — G6.1–G6.4 pass; G6.5 not tested (no printer; STLs + protocol delivered) |

Milestone 6 is now registered in milestone-6.md (2026-12-04, before any M6
code or held-out run). Its gates are registered after the shipped M1-M5 feature
set; the held-out evaluation is a single no-tuning pass (G6.1), and held-out
problems are concretely defined + signed off before running. Note (2026-12-04):
the held-out names are referenced in milestone-5.md and milestone-1.md, but
milestone-1 does not actually contain their definitions; milestone-6.md
proposed concrete parameters pending user sign-off. **Update (2026-12-05):** the
user confirmed them, the definitions ran once, and G6.1–G6.4 pass; G6.5 is not
tested (no printer). Results are in `milestone-6.md` and `docs/RESULTS.md`.

## Gate state by release

Which gate document each release was judged against, and what it closed. A row
names the release **at the time it shipped**; later re-measurements are dated
amendments in the gate document, not rewrites of the table above.

| Release | Gates exercised | State at that release |
|---|---|---|
| `0.1.0` (2026-12-05) | M0–M2, plus M3 except G3.5 | M0–M2 passed; M3 passed except G3.5 (second real adapter unavailable) |
| `0.2.0` (2026-12-30) | M3, M4, M5, M6 | Correctness-debt release: no new gates; **G5.4 re-measured** 2026-12-30 (reproduces 1.78e-15 / relDiff 0) and recorded as a dated amendment |
| `0.3.0` (in progress) | M3, M4, M5, M6 re-measurements | Scale-and-accuracy release. Amendments so far: **G3.2/G3.3** re-measured 2026-12-30 with compensated dots and best-iterate tracking (G3.2 residual 7.11e-6 / solution 1.12e-6; G3.3 compliance relative 8.1e-6, 100% agreement, was 0.0225%); **G5.4** amendment carried from 0.2.0; D1 resolved 2026-12-30 (SwiftShader runs the parity gates in CI, does not close G3.5). Remaining: the consolidated M4/G6 re-measurement after the 0.3.0 numerics work. |

A gate row that says "open" or "deferred" in the table above is the current
truth for that milestone; the release column records when it was last judged,
not whether it is now closed.
