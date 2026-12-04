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
   cantilever). Held-out problems are named in the milestone-1 document and are not
   executed until milestone 6.
4. **Measured, not estimated.** A gate that says "within 1e-6" needs a number that
   came from a run, with the command and the device recorded.
5. **Failures are published.** A failed gate is a result. It goes in the amendment
   log and, if it survives into the release, in the README status.

## Gates by milestone

| Milestone | Document | State |
|---|---|---|
| 0 | [milestone-0.md](milestone-0.md) | **passed** |
| 1 | [milestone-1.md](milestone-1.md) | passed except G1.2 (unsourced) |
| 2 | [milestone-2.md](milestone-2.md) | **passed** |
| 3 | [milestone-3.md](milestone-3.md) | passed except G3.5 (second GPU unavailable) |
| 4 | [milestone-4.md](milestone-4.md) | closed — G4.1/G4.2/G4.4 pass (G4.2 amended 2026-12-04); G4.3 128³ over budget, G4.5 open |
| 5 | [milestone-5.md](milestone-5.md) | closed — all six gates measured; G5.1/G5.5/G5.6 with dated amendments |
| 6 | `milestone-6.md` | to be registered before milestone 6 code |

Milestone 6 is deliberately not written yet: its thresholds depend on the shipped
feature set and on the held-out evaluation. Writing it now would be inventing
thresholds instead of deriving them.
