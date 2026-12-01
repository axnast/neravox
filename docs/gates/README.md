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
| 0 | [milestone-0.md](milestone-0.md) | **passed** except G0.7 (deploy) |
| 1 | [milestone-1.md](milestone-1.md) | registered, not started |
| 2 | [milestone-2.md](milestone-2.md) | registered, not started |
| 3 | `milestone-3.md` | to be registered before milestone 3 code |
| 4 | `milestone-4.md` | to be registered before milestone 4 code |
| 5 | `milestone-5.md` | to be registered before milestone 5 code |
| 6 | `milestone-6.md` | to be registered before milestone 6 code |

Milestones 3–6 are deliberately not written yet: their thresholds depend on numbers
from the milestones before them (CG iteration counts decide the multigrid gate; the
multigrid gate decides the resolution gate). Writing them now would be inventing
thresholds instead of deriving them.
