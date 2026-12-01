import { describe, expect, it } from "vitest";
import { BandedMatrix } from "../../src/solver/banded.ts";

/** Small dense Gaussian solve, independent of the banded LDLᵀ. */
function denseSolve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(m[i]![k]!) > Math.abs(m[p]![k]!)) p = i;
    [m[k], m[p]] = [m[p]!, m[k]!];
    for (let i = k + 1; i < n; i++) {
      const f = m[i]![k]! / m[k]![k]!;
      for (let j = k; j <= n; j++) m[i]![j] = m[i]![j]! - f * m[k]![j]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= m[i]![j]! * x[j]!;
    x[i] = s / m[i]![i]!;
  }
  return x;
}

describe("banded LDLᵀ", () => {
  it("matches a dense solve on a random SPD banded matrix", () => {
    const n = 24;
    const bw = 4;
    const a = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = Math.max(0, i - bw); j <= i; j++) {
        const v = i === j ? n + 2 : 1 / (1 + Math.abs(i - j));
        a[i]![j] = v;
        a[j]![i] = v;
      }
    }
    const band = new BandedMatrix(n, bw);
    for (let i = 0; i < n; i++) {
      for (let j = Math.max(0, i - bw); j <= i; j++) band.add(i, j, a[i]![j]!);
    }
    const rhs = Array.from({ length: n }, (_, i) => i + 1);
    const expected = denseSolve(a, rhs);
    const actual = band.solve(Float64Array.from(rhs));
    let error = 0;
    for (let i = 0; i < n; i++) error = Math.max(error, Math.abs(actual[i]! - expected[i]!));
    expect(error).toBeLessThan(1e-11);
  });

  it("masks a DOF to identity in both its row and its column", () => {
    const band = new BandedMatrix(6, 2);
    for (let i = 0; i < 6; i++) {
      band.add(i, i, 4);
      if (i > 0) band.add(i, i - 1, -1);
      if (i > 1) band.add(i, i - 2, -0.5);
    }
    band.setIdentity(3);
    expect(band.get(3, 3)).toBe(1);
    expect(band.get(3, 2)).toBe(0);
    expect(band.get(4, 3)).toBe(0);
    expect(band.get(5, 3)).toBe(0);
  });
});
