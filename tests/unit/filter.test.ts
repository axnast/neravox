import { describe, expect, it } from "vitest";
import { buildConeFilter2D } from "../../src/sim/filter.ts";

describe("cone filter (G1.5)", () => {
  it("is symmetric and has smaller row sums at the boundary", () => {
    const f = buildConeFilter2D(4, 4, 1.5);
    const dense = Array.from({ length: 16 }, (_, j) =>
      Array.from({ length: 16 }, (_, i) => {
        const e = new Float64Array(16);
        e[i] = 1;
        return f.forward(e)[j]! * f.rowSums[j]!;
      }),
    );
    let max = 0;
    for (let i = 0; i < 16; i++) {
      for (let j = 0; j < 16; j++) max = Math.max(max, Math.abs(dense[i]![j]! - dense[j]![i]!));
    }
    expect(max).toBeLessThan(1e-15);
    expect(f.rowSums[0]!).toBeLessThan(f.rowSums[5]!);
    expect(f.rowSums[5]!).toBeGreaterThan(0);
  });

  it("maps a uniform field to itself", () => {
    const f = buildConeFilter2D(6, 4, 2.4);
    const ones = new Float64Array(24).fill(1);
    const out = f.forward(ones);
    for (let i = 0; i < 24; i++) expect(out[i]!).toBeCloseTo(1, 14);
  });

  it("satisfies the adjoint identity", () => {
    const f = buildConeFilter2D(5, 4, 1.5);
    const x = Float64Array.from({ length: 20 }, (_, i) => 0.1 * (i + 1));
    const y = Float64Array.from({ length: 20 }, (_, i) => 0.03 * (20 - i));
    const hx = f.forward(x).map((v, i) => v * f.rowSums[i]!);
    const hy = f.forward(y).map((v, i) => v * f.rowSums[i]!);
    let a = 0;
    let b = 0;
    for (let i = 0; i < 20; i++) {
      a += hx[i]! * y[i]!;
      b += x[i]! * hy[i]!;
    }
    expect(Math.abs(a - b)).toBeLessThan(1e-13);
  });

  it("guards division by tiny x in ft=1 sensitivity", () => {
    const f = buildConeFilter2D(3, 3, 1.5);
    const x = new Float64Array(9);
    const dc = new Float64Array(9).fill(-1);
    const out = f.sensitivity(dc, x, 1);
    for (let i = 0; i < 9; i++) expect(Number.isFinite(out[i]!)).toBe(true);
  });
});
