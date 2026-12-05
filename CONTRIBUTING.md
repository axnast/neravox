# Contributing

Thanks for looking. This is a small, gate-driven project; the rules below keep
it honest.

## Setup

```bash
npm ci
npm run dev        # local app
npm test           # vitest
npm run typecheck  # tsc --noEmit
```

Node 20.19+ (the CI uses 22; the current toolchain is Vite 8 / Vitest 5).

## Before you change behaviour

1. Read the relevant gate document in [`docs/gates/`](docs/gates). Gates are
   written **before** the code they judge.
2. If you need a new threshold or a changed one, add a dated amendment to the
   gate document that keeps the old text visible. Silent edits are the failure
   mode the gate directory exists to prevent.
3. Do not tune on the held-out set (bridge, L-bracket, torsion block, mounting
   plate). It is evaluated once in M6 and is frozen.

## Checks

Every pull request must pass:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run bench:check
npm run build
npm audit
```

`npm run format` applies Prettier to the code (not the hand-formatted docs).
`npm run lint:fix` applies the safe ESLint fixes.

## Code style

- TypeScript, strict, `noUncheckedIndexedAccess` on.
- Prettier defaults with `printWidth: 100`, double quotes, semicolons.
- No new runtime dependencies without a reason; the shipped app has none. Dev
  dependencies are audited in CI.
- Keep numerical code in `src/` free of DOM and logging; logging belongs at the
  UI boundary (`src/ui/`).

## Observability

The app is client-only and sends nothing anywhere. Structured events are logged
to the browser console (JSON lines prefixed `[neravox]`); see
[`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md). Do not add analytics,
telemetry, remote logging or a server dependency.

## Commits

Short imperative subject, then a body explaining *why* and how it was verified.
Do not claim a gate passed unless the command and its output are recorded in the
gate document or `docs/RESULTS.md`.

## License and contributions

By submitting a contribution you agree it is licensed under the project license,
**PolyForm Noncommercial 1.0.0** (see [`LICENSE`](LICENSE)). Do not contribute
code you cannot license this way.

Commercial use of the project — including internal commercial engineering — is
not granted by the public license and requires a separate written license; see
[`COMMERCIAL.md`](COMMERCIAL.md).

## Security

Please do not open a public issue for a security problem. Email
<kamalsushanta@gmail.com> with “Neravox security” in the subject and give
enough detail to reproduce.
