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
    expect(symmetryError(result.density, problem.grid, [0])).toBe(0);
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
});
