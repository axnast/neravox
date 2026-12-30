import { describe, expect, it } from "vitest";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { optimize3d } from "../../../src/fem/simp3d.ts";
import { symmetryError } from "../../../src/sim/symmetry.ts";

describe("optimizer features", () => {
  it("keeps passive regions exact and a symmetric design symmetric", () => {
    const problem = cantilever3D(8, 2, 2, 0.3);
    const { nx, ny, nz } = problem.grid;
    const n = nx * ny * nz;
    const mask = new Int8Array(n);
    // symmetric in x (mirror i ↔ nx-1-i): a solid column at the clamped face and
    // a void patch on the top edge that does not sever the beam
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        mask[0 + nx * (j + ny * k)] = 1;
        mask[nx - 1 + nx * (j + ny * k)] = 1;
      }
    }
    mask[4 + nx * (ny - 1 + ny * (nz - 1))] = -1;
    mask[3 + nx * (ny - 1 + ny * (nz - 1))] = -1;
    const result = optimize3d(problem, {
      maxIterations: 3,
      cgTolerance: 1e-8,
      cgMaxIterations: 5000,
      projection: { betas: [1, 2], iterationsPerBeta: 2 },
      passive: mask,
      symmetry: [0],
    });
    for (let e = 0; e < n; e++) {
      if (mask[e] === 1) expect(result.density[e]).toBe(1);
      if (mask[e] === -1) expect(result.density[e]).toBe(0);
    }
    // symmetryError only checks designable pairs; passive pairs are exact.
    // 0.2.0: the update now runs on the reduced variable set (D6), so the
    // mirror pair goes through an independent `expandSymmetry` and the two
    // members can differ by a rounding bit (5.6e-17 at this grid) where the old
    // post-hoc averaging made them bit-identical. Symmetry holds to machine
    // precision, not by construction at the bit level.
    expect(symmetryError(result.density, problem.grid, [0])).toBeLessThan(1e-15);
  });

  it("scales a load case quadratically, as compliance must", () => {
    const problem = cantilever3D(8, 2, 2, 0.3);
    const doubled = new Float64Array(problem.loads.length);
    for (let i = 0; i < doubled.length; i++) doubled[i] = 2 * problem.loads[i]!;
    const result = optimize3d(problem, {
      maxIterations: 2,
      loadCases: [problem.loads, doubled],
    });
    expect(result.caseCompliances).toHaveLength(2);
    const [single, twice] = result.caseCompliances!;
    expect(single!).toBeGreaterThan(0);
    expect(twice! / single!).toBeCloseTo(4, 6);
  });

  it("starts from a supplied design and rejects a mismatched one", () => {
    const problem = cantilever3D(4, 2, 2, 0.3);
    const n = problem.mesh.nElem;
    const hot = new Float64Array(n).fill(0.5);
    const fromHot = optimize3d(problem, { maxIterations: 1, initialDensity: hot });
    const fromUniform = optimize3d(problem, { maxIterations: 1 });
    let differs = false;
    for (let e = 0; e < n; e++) {
      if (Math.abs(fromHot.density[e]! - fromUniform.density[e]!) > 1e-6) differs = true;
    }
    expect(differs).toBe(true);
    // the start is copied, never aliased
    expect(hot.every((v) => v === 0.5)).toBe(true);
    expect(() =>
      optimize3d(problem, { maxIterations: 1, initialDensity: new Float64Array(3) }),
    ).toThrow(/size differ/);
  });

  it("holds the projected volume to the requested tolerance", () => {
    // 4x2x2 is tiny, but the constraint is enforced on the projected field, so
    // this exercises the bisection path rather than the λ-only one.
    const problem = cantilever3D(4, 2, 2, 0.3);
    const result = optimize3d(problem, {
      maxIterations: 6,
      projection: { betas: [1, 2, 4], iterationsPerBeta: 2 },
      volumeTolerance: 1e-6,
    });
    expect(Math.abs(result.volume - 0.3)).toBeLessThanOrEqual(1e-6);
  });
});
