import { describe, expect, it } from "vitest";
import { decodeInputs, encodeInputs, type AppInputs } from "../../../src/ui/permalink.ts";

const base: AppInputs = {
  problem: "cantilever",
  grid: { nx: 32, ny: 16, nz: 16 },
  iters: 72,
  volfrac: 0.3,
  proj: true,
  passive: "clamp",
  symmetry: [1],
};

describe("permalink encoding", () => {
  it("round-trips a full set of inputs", () => {
    const query = encodeInputs(base);
    expect(query.startsWith("?")).toBe(true);
    const decoded = decodeInputs(new URLSearchParams(query.slice(1)));
    expect(decoded).toEqual({
      problem: "cantilever",
      grid: { nx: 32, ny: 16, nz: 16 },
      iters: 72,
      volfrac: 0.3,
      proj: true,
      passive: "clamp",
      symmetry: [1],
    });
  });

  it("always writes sym, so an empty selection decodes as 'no planes'", () => {
    const query = encodeInputs({ ...base, symmetry: [] });
    expect(query).toContain("sym=");
    expect(decodeInputs(new URLSearchParams(query.slice(1))).symmetry).toEqual([]);
    // No sym key at all means the link said nothing about planes.
    expect(decodeInputs(new URLSearchParams("problem=cantilever")).symmetry).toBeUndefined();
  });

  it("forgives garbage instead of failing to boot", () => {
    const decoded = decodeInputs(
      new URLSearchParams("problem=nope&grid=xx&iters=abc&volfrac=-3&proj=maybe&sym=9,2"),
    );
    expect(decoded.problem).toBe("nope"); // caller checks against the registry
    expect(decoded.grid).toBeUndefined();
    expect(decoded.iters).toBeUndefined();
    expect(decoded.volfrac).toBeUndefined();
    expect(decoded.proj).toBeUndefined();
    expect(decoded.symmetry).toEqual([2]);
  });

  it("clamps iterations and volume fraction into the inputs' own limits", () => {
    const decoded = decodeInputs(new URLSearchParams("iters=9999&volfrac=5"));
    expect(decoded.iters).toBe(200);
    expect(decoded.volfrac).toBe(0.9);
    const low = decodeInputs(new URLSearchParams("iters=0.2&volfrac=0.001"));
    expect(low.iters).toBe(1);
    expect(low.volfrac).toBe(0.05);
  });

  it("accepts proj=0 as false and rejects a grid with a zero dimension", () => {
    const decoded = decodeInputs(new URLSearchParams("proj=0&grid=0x8x8"));
    expect(decoded.proj).toBe(false);
    expect(decoded.grid).toBeUndefined();
  });
});
