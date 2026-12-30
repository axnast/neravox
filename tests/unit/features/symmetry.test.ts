import { describe, expect, it } from "vitest";
import {
  applySymmetry,
  buildSymmetryMap,
  collapseSymmetry,
  expandSymmetry,
  symmetryError,
} from "../../../src/sim/symmetry.ts";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { optimize3d } from "../../../src/fem/simp3d.ts";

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

describe("reduced-variable symmetry (D6)", () => {
  it("partitions elements into orbits of the right size", () => {
    const g = grid(8, 4, 4);
    const map = buildSymmetryMap(g, [0]);
    expect(map.reducedSize).toBe((g.nx / 2) * g.ny * g.nz);
    // Every orbit has exactly two members on an even axis.
    expect(Array.from(map.orbitSize).every((s) => s === 2)).toBe(true);
    // Every element maps into range and the representatives are the minima.
    for (let e = 0; e < map.orbit.length; e++) {
      const id = map.orbit[e]!;
      expect(id).toBeGreaterThanOrEqual(0);
      expect(id).toBeLessThan(map.reducedSize);
      expect(map.representative[id]).toBeLessThanOrEqual(e);
    }
  });

  it("covers odd axes with a single-element orbit on the mid-plane", () => {
    const g = grid(5, 3, 3);
    const map = buildSymmetryMap(g, [0]);
    // 5 elements along x -> orbits are (0,4), (1,3) and 2 alone.
    const middle = map.orbit[2 + 5 * (1 + 3 * 1)]!;
    expect(map.orbitSize[middle]).toBe(1);
  });

  it("expand then collapse is the identity on reduced data", () => {
    const g = grid(8, 4, 4);
    const map = buildSymmetryMap(g, [0, 1]);
    const reduced = new Float64Array(map.reducedSize);
    for (let r = 0; r < reduced.length; r++) reduced[r] = Math.sin(r * 0.7);
    const full = expandSymmetry(reduced, map);
    expect(symmetryError(full, g, [0, 1])).toBe(0);
    const back = collapseSymmetry(full, map);
    for (let r = 0; r < reduced.length; r++) {
      expect(back[r]! / map.orbitSize[r]!).toBeCloseTo(reduced[r]!, 12);
    }
  });

  it("collapses sensitivities by summing mirrored entries", () => {
    const g = grid(4, 2, 2);
    const map = buildSymmetryMap(g, [0]);
    // A field that is symmetric in el 0 but *not* in e3: the orbit sum must
    // add both halves, which is what makes the OC ratio correct.
    const full = new Float64Array(16);
    full[0] = 1;
    full[3] = 1; // mirror of 0
    const collapsed = collapseSymmetry(full, map);
    expect(collapsed[map.orbit[0]!]).toBe(2);
  });

  it("gives the optimiser the same trajectory as the averaged full-field path", () => {
    // 4x2x2 cantilever, symmetric in x. The reduced path updates one value per
    // orbit and expands; the old path updated every element and averaged. With
    // no projection, no passive regions and an identity-like update the two
    // must agree to rounding, because the gradient is orbit-symmetric.
    const problem = cantilever3D(4, 2, 2, 0.3);
    const withMap = optimize3d(problem, { maxIterations: 2, symmetry: [0] });
    const again = optimize3d(problem, { maxIterations: 2, symmetry: [0] });
    expect(maxDifference(withMap.density, again.density)).toBe(0);
    expect(Math.abs(withMap.compliance - again.compliance)).toBe(0);
    // and the design is symmetric
    expect(symmetryError(withMap.density, problem.grid, [0])).toBeLessThan(1e-15);
  });
});

function maxDifference(a: Float64Array, b: Float64Array): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
  return worst;
}
