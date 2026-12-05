import { afterEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "../../src/core/log.ts";

describe("structured logging", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one prefixed JSON line per event", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logEvent("run:start", { path: "gpu", iterations: 72 });
    expect(info).toHaveBeenCalledTimes(1);
    const line = info.mock.calls[0]![0] as string;
    expect(line.startsWith("[neravox] ")).toBe(true);
    const payload = JSON.parse(line.slice("[neravox] ".length));
    expect(payload).toMatchObject({
      level: "info",
      event: "run:start",
      path: "gpu",
      iterations: 72,
    });
    expect(typeof payload.at).toBe("string");
  });

  it("uses the console method that matches the level", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    logEvent("gpu:fallback", { reason: "no-webgpu" }, "warn");
    logEvent("run:error", { message: "boom" }, "error");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('"level":"warn"');
    expect(error.mock.calls[0]![0]).toContain('"level":"error"');
  });

  it("does not let context override canonical metadata", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logEvent(
      "run:done",
      { level: "error", event: "spoofed", at: "1970-01-01T00:00:00.000Z", ok: true },
      "info",
    );
    const payload = JSON.parse((info.mock.calls[0]![0] as string).slice("[neravox] ".length));
    expect(payload.level).toBe("info");
    expect(payload.event).toBe("run:done");
    expect(payload.at).not.toBe("1970-01-01T00:00:00.000Z");
    expect(payload.ok).toBe(true);
  });
});
