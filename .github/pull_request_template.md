# Pull request

## What this changes

<!-- One or two sentences. Link the gate it is meant to move. -->

## Gate impact

- [ ] This does not touch a gate.
- [ ] This is the code a registered gate is about to judge: `<docs/gates/milestone-N.md>`
- [ ] This changes a gate threshold, and it is recorded as a dated amendment in the
      gate document (not a silent edit).

## Scope

- [ ] No stress constraints
- [ ] No multi-material design
- [ ] No manufacturing constraints beyond the density filter
- [ ] No server-side compute
- [ ] No new UI framework or new language toolchain

_Check these deliberately. Each one has been ruled out for v1 in `docs/ROADMAP.md`,
and the cost of a "small addition" here is a milestone that never ships._

## Verification

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run bench:check
npm run build
npm audit --audit-level=high
```

- [ ] Numbers quoted in this PR come from a run, not from an estimate.
- [ ] If a benchmark number changed, a record exists in `bench/results/` and
      `docs/BENCHMARKS.md` was regenerated with `npm run bench`.
