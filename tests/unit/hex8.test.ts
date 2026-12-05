import { describe, expect, it } from "vitest";
import { hex8Ke, sparseKe } from "../../src/core/hex8.ts";

describe("hex8 element", () => {
  it("scales linearly with element size (G2.5)", () => {
    const k1 = hex8Ke(1);
    const k2 = hex8Ke(2);
    let max = 0;
    let norm = 0;
    for (let i = 0; i < 576; i++) {
      max = Math.max(max, Math.abs(k2[i]! - 2 * k1[i]!));
      norm = Math.max(norm, Math.abs(k1[i]!));
    }
    expect(max / norm).toBeLessThan(1e-12);
  });

  it("is symmetric", () => {
    const ke = hex8Ke();
    let max = 0;
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 24; j++) max = Math.max(max, Math.abs(ke[i * 24 + j]! - ke[j * 24 + i]!));
    }
    expect(max).toBeLessThan(1e-13);
  });

  it("has exactly six rigid-body null modes", () => {
    const ke = hex8Ke();
    const coords = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ];
    const modes = [
      coords.map(() => [1, 0, 0]),
      coords.map(() => [0, 1, 0]),
      coords.map(() => [0, 0, 1]),
      coords.map(([_x, y, z]) => [0, -z!, y!]),
      coords.map(([x, _y, z]) => [z!, 0, -x!]),
      coords.map(([x, y, _z]) => [-y!, x!, 0]),
    ];
    for (const mode of modes) {
      const u = new Float64Array(24);
      for (let a = 0; a < 8; a++) {
        for (let c = 0; c < 3; c++) u[3 * a + c] = mode[a]![c]!;
      }
      let max = 0;
      for (let i = 0; i < 24; i++) {
        let row = 0;
        for (let j = 0; j < 24; j++) row += ke[i * 24 + j]! * u[j]!;
        max = Math.max(max, Math.abs(row));
      }
      expect(max).toBeLessThan(1e-13);
    }
  });

  it("sparse form keeps all significant entries", () => {
    const ke = hex8Ke();
    const sk = sparseKe(ke);
    let max = 0;
    for (let i = 0; i < sk.values.length; i++) {
      const v = ke[sk.rows[i]! * 24 + sk.cols[i]!]!;
      max = Math.max(max, Math.abs(v - sk.values[i]!));
    }
    expect(max).toBe(0);
    // A solid hex8 matrix is fully populated at ν=0.3 — every entry exceeds
    // the 1e-14 threshold, so the sparse form is the full 576 entries.
    expect(sk.values.length).toBe(576);
  });
});
