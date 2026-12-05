# Observability

Neravox is a static, client-only application. It has **no server, no telemetry,
no analytics and no remote logging**. Design files and results never leave the
tab. That is a product promise, not an omission.

## What exists

- **Structured console events.** `logEvent` in [`src/core/log.ts`](../src/core/log.ts)
  writes one JSON line per event, prefixed with `[neravox]`:

  ```json
  [neravox] {"level":"info","event":"run:done","at":"2026-12-05T12:00:00.000Z","path":"gpu","grid":[32,16,16],"iterations":72,"compliance":6.6443,"ms":96700}
  ```

  Events cover the run lifecycle (`run:start`, `run:done`, `run:error`), STL
  download (`stl:download`), and GPU fallback (`gpu:fallback`). They are for
  debugging in the browser console; they are not collected or transmitted.

- **The device-probe report.** The landing page can download a JSON record
  (adapter, limits, capacity, compute round-trip). That is the only supported way
  to capture environment data, and the user performs it explicitly.

- **The on-screen iteration log**, so a run is observable without opening
  DevTools.

## What does not exist, on purpose

- No Sentry/RUM/analytics SDK.
- No cookies or local storage of designs.
- No background requests after load. The end-to-end test asserts
  `postLoadRequests: []` (`npm run e2e`).

## If you need production monitoring

Fork and add it behind your own consent and privacy policy. Do not send the
optimization inputs: they are the user's design data. A commercial license does
not include telemetry infrastructure; see [`COMMERCIAL.md`](../COMMERCIAL.md).
