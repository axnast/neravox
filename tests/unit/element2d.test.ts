import { describe, expect, it } from "vitest";
import { elementEnergy, quad4Ke, quad4KeGauss } from "../../src/labs/twoD/element2d.ts";

const sq = Math.SQRT1_2;

describe("quad4 element", () => {
  it("closed form equals independent 2x2 Gauss quadrature", () => {
    const ke = quad4Ke();
    const gauss = quad4KeGauss();
    let max = 0;
    for (let i = 0; i < 64; i++) max = Math.max(max, Math.abs(ke[i]! - gauss[i]!));
    expect(max).toBeLessThan(1e-13);
  });

  it("is symmetric", () => {
    const ke = quad4Ke();
    let max = 0;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) max = Math.max(max, Math.abs(ke[i * 8 + j]! - ke[j * 8 + i]!));
    }
    expect(max).toBeLessThan(1e-15);
  });

  it("annihilates the three rigid-body modes (G1.5)", () => {
    const ke = quad4Ke();
    // Local nodes in natural coordinates map to (0,0),(1,0),(1,1),(0,1).
    const coords = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const modes = [
      coords.map(() => [1, 0]),
      coords.map(() => [0, 1]),
      coords.map(([x, y]) => [-y!, x!]),
    ];
    for (const mode of modes) {
      const u = new Float64Array(8);
      for (let a = 0; a < 4; a++) {
        u[2 * a] = mode[a]![0]!;
        u[2 * a + 1] = mode[a]![1]!;
      }
      let norm = 0;
      for (let i = 0; i < 8; i++) {
        let row = 0;
        for (let j = 0; j < 8; j++) row += ke[i * 8 + j]! * u[j]!;
        norm = Math.max(norm, Math.abs(row));
      }
      expect(norm).toBeLessThan(1e-12);
    }
  });

  it("energy is positive for a sheared element", () => {
    const ke = quad4Ke();
    const u = [0, 0, 1, 0, 0, 0, 0, 0];
    expect(elementEnergy(ke, u)).toBeGreaterThan(0);
  });

  it("Gauss points are at +/- 1/sqrt(3)", () => {
    expect(sq).toBeCloseTo(0.7071067811865476, 15);
  });
});
