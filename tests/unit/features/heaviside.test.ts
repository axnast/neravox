import { describe, expect, it } from "vitest";
import { betaAt, CONTINUATION_BETAS, heaviside } from "../../../src/sim/heaviside.ts";
import type { DensityFilter } from "../../../src/sim/filter.ts";
import { ocUpdate } from "../../../src/sim/oc.ts";

describe("Heaviside projection", () => {
  it("fixes the endpoints and the η point", () => {
    for (const beta of [1, 4, 32, 256]) {
      const p = heaviside(beta, 0.5);
      const out = p.forward(Float64Array.from([0, 0.5, 1]));
      expect(out[0]!).toBeLessThan(1e-12);
      expect(out[1]!).toBeCloseTo(0.5, 12);
      expect(Math.abs(out[2]! - 1)).toBeLessThan(1e-12);
    }
  });

  it("is monotone and stays inside [0,1]", () => {
    const rho = new Float64Array(101);
    for (let i = 0; i <= 100; i++) rho[i] = i / 100;
    for (const beta of [1, 8, 32]) {
      const out = heaviside(beta, 0.5).forward(rho);
      for (let i = 0; i < out.length; i++) {
        expect(out[i]!).toBeGreaterThanOrEqual(0);
        expect(out[i]!).toBeLessThanOrEqual(1);
        if (i > 0) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]! - 1e-15);
      }
    }
  });

  it("has the analytic derivative", () => {
    const points = Float64Array.from([0, 0.05, 0.2, 0.5, 0.8, 0.95, 1]);
    for (const beta of [1, 4, 32]) {
      const p = heaviside(beta, 0.5);
      const d = p.derivative(points);
      const h = 1e-6;
      for (let i = 0; i < points.length; i++) {
        const lo = Math.max(0, points[i]! - h);
        const hi = Math.min(1, points[i]! + h);
        const numeric =
          (p.forward(Float64Array.from([hi]))[0]! - p.forward(Float64Array.from([lo]))[0]!) /
          (hi - lo);
        expect(Math.abs(d[i]! - numeric)).toBeLessThan(1e-5);
        expect(d[i]!).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("rejects a non-positive β", () => {
    expect(() => heaviside(0)).toThrow();
    expect(() => heaviside(-4)).toThrow();
  });
});

describe("β continuation schedule", () => {
  it("holds each β for the registered number of iterations", () => {
    expect(betaAt(1, CONTINUATION_BETAS, 3)).toBe(1);
    expect(betaAt(3, CONTINUATION_BETAS, 3)).toBe(1);
    expect(betaAt(4, CONTINUATION_BETAS, 3)).toBe(2);
    expect(betaAt(13, CONTINUATION_BETAS, 3)).toBe(16);
    expect(betaAt(999, CONTINUATION_BETAS, 3)).toBe(32);
  });
});

const identity: DensityFilter = {
  n: 4,
  rowSums: new Float64Array(4).fill(1),
  forward: (x) => x.slice(),
  sensitivity: (dc) => dc.slice(),
  volumeSensitivity: () => new Float64Array(4).fill(1),
};

describe("OC with projection", () => {
  it("enforces the volume on the projected field", () => {
    const x = new Float64Array(4).fill(0.5);
    const dc = new Float64Array(4).fill(-1);
    const dv = new Float64Array(4).fill(1);
    const projection = heaviside(8, 0.5);
    const out = ocUpdate(x, dc, dv, identity, 1, 0.5, { projection, volumeTolerance: 1e-6 });
    const projected = projection.forward(out.filtered);
    const volume = projected.reduce((a, b) => a + b, 0) / 4;
    expect(Math.abs(volume / 0.5 - 1)).toBeLessThan(1e-4);
    expect(out.xPhys).toEqual(projected);
  });
});
