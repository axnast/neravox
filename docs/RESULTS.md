# Milestone 1 results

Recorded 2026-12-01 on the development machine (AMD RDNA-2, 2 GiB storage binding;
see `bench/results/2026-12-01T08-56-43-651Z-device.json`). All numbers below come
from `npm run golden`, `npm run test:golden`, `npm test` and `npm run solve:2d`.

## Trajectories

| Problem | Iterations | Final compliance | Final volume | `c_final / c_init` |
|---|---:|---:|---:|---:|
| MBB 60×20, `ft=2` (external anchor) | 144 | 233.714573 | 0.500004 | 0.232 |
| MBB 60×20, `ft=1` (second golden) | 106 | 216.813663 | 0.499867 | 0.215 |
| Cantilever 60×30, `ft=2` (internal) | 165 | 88.361388 | 0.399990 | — |

The MBB and cantilever results come from two independent implementations of the
same algorithm and agree to the tolerances below.

## Gates

| Gate | Result | Evidence |
|------|--------|----------|
| G1.1 T1 | pass | max relative error 3.14e-12 (MBB), 2.14e-12 (cantilever); gate 1e-11 |
| G1.1 T2 | pass | max 9.60e-12 (MBB ft=2); gate 1e-10 |
| G1.1 T3 | pass | max 1.62e-11 (MBB ft=2); gate 1e-9 |
| G1.1 T4 | pass | 100% of elements on the same side of 0.5; `max|x−x_ref| < 1e-9` |
| G1.2 | **unsourced** | Paper tables contain computation times, not compliance; Octave install cancelled. Recorded as a gap, not a pass. |
| G1.3 | pass | `|V/V* − 1| = 8e-6` at convergence; gate 1e-3 |
| G1.4 | pass | `c_final/c_init = 0.232` for MBB ft=2; gate [0.10, 0.50] |
| G1.5 | pass | `H = Hᵀ` to 1e-15 (unit test); assembled K symmetric to 0 in the band store |
| G1.6 | pass | two runs produce byte-identical `series` and density arrays |
| G1.7 | pass | `filter.ts` and `oc.ts` are shared; direct solve used as in the reference |

## Chaos probe

Running the TS solver with every global reduction in reverse order and comparing
against the forward run:

```
chaos: r_200 = 1.039e-13 over 144 iterations
```

The fixed-point map is not chaotic at this scale; the cross-language floor
(1.6e-11) is set by the different sparse solve and reduction orders, not by
amplification. This is why the late-iteration gate could be set at 1e-9 rather
than the 1e-6 reserved in the plan.

## Bugs found and fixed

The gate exercise caught three real errors while building the port:

1. **KE block layout.** The listing's `[A11 A12; A12' A11]` partitions the eight
   DOFs into two groups of four (each holding `ux,uy` for two nodes), not four
   node blocks. The first implementation produced a valid-looking but wrong
   element; the Gauss-oracle test caught it (`max|KE−Gauss| = 0.48`). This is
   exactly why the test oracle is independent of the closed form.
2. **`setIdentity` in the banded solver.** Lower-band storage is `band[i,k] = A(i,i−k)`;
   zeroing a fixed row used the wrong index and left the matrix indefinite
   (negative pivot at DOF 2551). The unit test for row/column masking now covers it.
3. **Node ESM imports.** The CLI needs explicit `.ts` extensions and cannot use
   TypeScript parameter properties. `src/sim/filter.ts` was adjusted accordingly.

## Open item

G1.2 needs an external value. The paper's Tables 1–3 give computation times;
no compliance value is published numerically. An Octave run of the pinned
`top88.m` would close it in a few minutes. Until then the milestone is reported
as "done except G1.2" everywhere.

## Commands

```bash
npm run golden       # regenerate tests/golden/*.json from the Python port
npm run test:golden  # tiered trajectory comparison + chaos probe
npm test             # unit + golden (38 tests)
npm run solve:2d -- --problem mbb --plot
```
