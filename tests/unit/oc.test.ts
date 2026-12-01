import { describe, expect, it } from "vitest";
import { MOVE_LIMIT } from "../../src/core/constants.ts";
import type { DensityFilter } from "../../src/sim/filter.ts";
import { ocUpdate } from "../../src/sim/oc.ts";

const identity: DensityFilter = {
  n: 4,
  rowSums: new Float64Array(4).fill(1),
  forward: (x) => x.slice(),
  sensitivity: (dc) => dc.slice(),
  volumeSensitivity: () => new Float64Array(4).fill(1),
};

describe("optimality criteria", () => {
  it("meets the volume constraint to the bisection precision (G1.3)", () => {
    const x = new Float64Array(4).fill(0.5);
    const dc = new Float64Array(4).fill(-1);
    const dv = new Float64Array(4).fill(1);
    const out = ocUpdate(x, dc, dv, identity, 1, 0.5);
    const volume = out.xPhys.reduce((a, b) => a + b, 0) / 4;
    expect(Math.abs(volume / 0.5 - 1)).toBeLessThan(1e-3);
  });

  it("respects the move limit and box constraints", () => {
    const x = Float64Array.from([0.5, 0.01, 0.99, 0.3]);
    const dc = Float64Array.from([-1, -4, -0.01, -2]);
    const dv = new Float64Array(4).fill(1);
    const out = ocUpdate(x, dc, dv, identity, 1, 0.5);
    for (let i = 0; i < 4; i++) {
      expect(out.x[i]!).toBeGreaterThanOrEqual(0);
      expect(out.x[i]!).toBeLessThanOrEqual(1);
      expect(Math.abs(out.x[i]! - x[i]!)).toBeLessThanOrEqual(MOVE_LIMIT + 1e-12);
    }
  });

  it("terminates the bisection within the registered budget", () => {
    const x = new Float64Array(4).fill(0.5);
    const dc = new Float64Array(4).fill(-2);
    const dv = new Float64Array(4).fill(1);
    const out = ocUpdate(x, dc, dv, identity, 1, 0.25);
    expect(out.bisections).toBeLessThan(200);
    expect(out.lambda).toBeGreaterThan(0);
  });
});
