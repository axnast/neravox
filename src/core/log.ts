/**
 * Structured, client-side events.
 *
 * One JSON object per line, prefixed `[neravox]`, written to the browser
 * console. Nothing is stored, buffered or transmitted; the app has no server and
 * no telemetry. See `docs/OBSERVABILITY.md`.
 */

export type LogLevel = "info" | "warn" | "error";
export type LogContext = Record<string, unknown>;

export function logEvent(event: string, context: LogContext = {}, level: LogLevel = "info"): void {
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...context });
  if (level === "error") console.error(`[neravox] ${line}`);
  else if (level === "warn") console.warn(`[neravox] ${line}`);
  else console.info(`[neravox] ${line}`);
}
