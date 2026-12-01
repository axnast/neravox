import { describe, expect, it } from "vitest";
import { cantilever, mbb } from "../../src/labs/twoD/mesh2d.ts";

describe("2D reference mesh", () => {
  it("uses the published element DOF ordering", () => {
    const p = mbb({ ft: 2 });
    expect(Array.from(p.edof.slice(0, 8))).toEqual([2, 3, 44, 45, 42, 43, 0, 1]);
    expect(p.nDof).toBe(2 * 61 * 21);
  });

  it("places the MBB load and supports as in the listing", () => {
    const p = mbb({ ft: 2 });
    expect(p.loads[1]).toBe(-1);
    expect(p.loads.reduce((a, b) => a + Math.abs(b), 0)).toBe(1);
    expect(Array.from(p.fixed).filter(Boolean).length).toBe(22);
    expect(p.fixed[0]).toBe(1);
    expect(p.fixed[1]).toBe(0);
    expect(p.fixed[p.fixed.length - 1]).toBe(1);
  });

  it("splits the cantilever tip load between the two mid-height nodes", () => {
    const p = cantilever();
    const loaded = Array.from(p.loads)
      .map((v, i) => [i, v] as const)
      .filter(([, v]) => v !== 0);
    expect(loaded.length).toBe(2);
    expect(loaded.every(([, v]) => v === -0.5)).toBe(true);
    for (let j = 1; j <= 31; j++) {
      const n = j + 31 * 60;
      expect(p.fixed[2 * n - 2]).toBe(0);
      expect(p.fixed[2 * n - 1]).toBe(0);
    }
  });
});
