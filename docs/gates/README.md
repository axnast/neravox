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
| 4 | [milestone-4.md](milestone-4.md) | closed — **G4.1 passes at 32³ (0.1534) and 128³ (0.1558)** after the 2026-12-06 spectral fix; G4.2 pass (amended); G4.3/G4.4 pass on the earlier record, pair re-measuring; G4.5 deferred (amended) |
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
