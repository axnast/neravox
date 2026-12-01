# Milestone 0 gates: scaffold, device probe, continuous integration

**Status: PASSED** (registered 2026-12-01, closed 2026-12-01)

The scaffold is not shipped code, but it is what every later number rests on: the
build, the CI, and the device report that stamps a benchmark. These gates make sure
the foundation is measurable rather than assumed.

## Gates

| Gate | Metric | Pass threshold |
|------|--------|----------------|
| G0.1 | `npm run typecheck && npm test && npm run build` | exit 0, zero test failures |
| G0.2 | `npm run bench:check` on a clean `bench/results/` | exit 0, "0 records valid, 0 problems" |
| G0.3 | `npm run bench` with an empty `bench/results/` | rewrites the table idempotently; second run reports "no changes" |
| G0.4 | `npm run bench:check` against a deliberately malformed record | exit 1, and the record is *not* rendered |
| G0.5 | Device probe on the dev machine | non-empty adapter name, all eleven solver-relevant limits present, derived capacity computed, compute round-trip `ok: true` |
| G0.6 | Probe failure path with WebGPU absent | page states the reason and names a supported browser; no unhandled rejection |
| G0.7 | Deploy workflow on `main` | public URL serves the probe page over HTTPS |
| G0.8 | Documentation | every section linked from the README exists; no milestone marked done without a gate file |

## Results

Recorded 2026-12-01 on the development machine.

| Gate | Result | Evidence |
|------|--------|----------|
| G0.1 | pass | `tsc --noEmit` clean, 16 unit tests, `vite build` → 11.1 kB JS / 4.9 kB CSS gzipped to 4.8 / 1.8 |
| G0.2 | pass | `bench:check — 0 record(s) valid, 0 problem(s)` |
| G0.3 | pass | generated the empty table, second invocation reported no changes |
| G0.4 | pass | a record with a bad timestamp, a missing adapter and a missing binding size was rejected with all three problems named, exit code 1, and nothing written |
| G0.5 | pass | `bench/results/2026-12-01T08-56-43-651Z-device.json`: `amd · rdna-2`, `isFallbackAdapter: false`, 2.00 GiB binding, 14 limits, capacity ≈ 563³, compute round-trip OK |
| G0.6 | pass | `describeProbeFailure` unit-tested for all three codes; the failure UI was rendered for real with `?nogpu` and screenshotted — it names the reason, names Chrome/Edge, and leaves no unhandled rejection |
| G0.7 | pass | <https://axnast.github.io/neravox/> returns 200; the hashed JS and CSS assets return 200 with the right content types |
| G0.8 | pass | every README link resolves inside the repo; no milestone is marked done without a gate file |

Two findings from the probe that change design assumptions:

- **Bytes are not the binding constraint; buffer count is.** This adapter exposes 8
  storage buffers per shader stage and 4 bind groups, with 2 GiB per binding. A CG
  step wants `u`, `r`, `p`, `q`, `diag` in one stage, so the kernel layout is
  constrained by *count*, not size. Recorded as D13 in `docs/DESIGN.md`.
- **563³ is a ceiling, not a target.** It is the largest cube whose single nodal
  field fits in one binding. A solve needs four or five such fields, so the number
  shown on the page is deliberately labelled a ceiling.

G0.7 took two attempts. The first Deploy run failed at `actions/configure-pages`
because the repository had never had Pages enabled, and the workflow assumed it had
been. Pages was enabled on the repository, and the workflow now passes
`enablement: true` so a fresh clone of this repo can deploy itself without a manual
settings step. That is recorded rather than hidden: the gate exists to catch exactly
this class of "works on my machine" assumption.

The badge and the Pages URL both point at `axnast/neravox`; the repository was
renamed from its working name during this milestone, and GitHub redirects the old
URL. If the repo ever moves again, the only code change needed is `REPO_URL` in
`src/config.ts`.

## Amendments

_None yet._
