# Reference implementation (milestone 1)

This directory is the external anchor for the 2D solver. It is **not** part of the
shipped application and is not covered by the project license — see [`NOTICE`](NOTICE).

## What lives here

- `manifest.json` — the pinned listing (URL + SHA-256, never the authors' source),
  the paper reference, and the exact parameters of every golden problem.
- `simp88.py` — a faithful Python implementation of the published algorithm using
  SciPy's sparse solve. This is layer **L1** in the gate document.
- `octave/` — transcripts of the unmodified pinned listing under GNU Octave,
  the external anchor for G1.2 (see `octave/README.md`).

## Regenerating goldens

```bash
npm run golden
```

writes `tests/golden/*.json`. Run it only when a parameter or the port changes;
the committed files are the evidence, not a cache.

## Why not bit-exact

L1 uses SciPy's `spsolve` and vectorised NumPy reductions; the TypeScript
implementation uses a banded LDLᵀ and explicit serial sums. They are independent
implementations of the same algorithm, so agreement is measured in tiers rather
than asserted as bit equality. `docs/gates/milestone-1.md` records the tiers and
the chaos probe that sets the late-iteration tolerance.
