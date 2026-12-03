import { describe, expect, it } from "vitest";
import { applySymmetry, symmetryError } from "../../../src/sim/symmetry.ts";

function grid(nx: number, ny: number, nz: number) {
  return { nx, ny, nz };
}

describe("symmetry planes", () => {
  it("mirrors a field across one axis exactly", () => {
    const g = grid(4, 3, 2);
    const x = new Float64Array(4 * 3 * 2);
    for (let e = 0; e < x.length; e++) x[e] = Math.sin(e * 1.7);
    const before = x.reduce((a, b) => a + b, 0);
    applySymmetry(x, g, [0]);
    expect(symmetryError(x, g, [0])).toBe(0);
    // averaging pairs preserves the sum
    expect(Math.abs(x.reduce((a, b) => a + b, 0) - before)).toBeLessThan(1e-12);
    // a second application is a no-op
    const copy = x.slice();
    applySymmetry(x, g, [0]);
    expect(Array.from(x)).toEqual(Array.from(copy));
  });

  it("handles several axes and an odd element count", () => {
    const g = grid(5, 3, 3);
    const x = new Float64Array(5 * 3 * 3);
    for (let e = 0; e < x.length; e++) x[e] = Math.cos(e * 0.31);
    applySymmetry(x, g, [0, 1, 2]);
    expect(symmetryError(x, g, [0, 1, 2])).toBe(0);
  });

  it("reports the asymmetry of an untouched field", () => {
    const g = grid(4, 1, 1);
    const x = Float64Array.from([0, 1, 2, 3]);
    expect(symmetryError(x, g, [0])).toBe(3);
  });

  it("rejects a mismatched field", () => {
    expect(() => applySymmetry(new Float64Array(3), grid(4, 1, 1), [0])).toThrow();
  });
});
