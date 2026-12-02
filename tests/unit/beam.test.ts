import { describe, expect, it } from "vitest";
import { hex8Ke } from "../../src/core/hex8.ts";
import { ElementScatterOperator } from "../../src/fem/cpu/elementScatter.ts";
import { cantilever3D, timoshenkoTip, tipDeflection } from "../../src/fem/problems/cantilever.ts";
import { pcg } from "../../src/solver/cg.ts";

function tip(nx: number): { error: number; deflection: number } {
  const p = cantilever3D(nx, 8, 8);
  const ke = hex8Ke();
  const op = new ElementScatterOperator(p.mesh, ke, p.fixed, p.Emin, p.penal);
  const diag = new Float64Array(p.mesh.nDof);
  op.diagonal(diag);
  const u = pcg(op, p.loads, diag, { tolerance: 1e-11, maxIterations: 5000 });
  expect(u.converged).toBe(true);
  // The applied load is -z, so the computed tip displacement is negative;
  // compare magnitudes against the positive Timoshenko prediction.
  const deflection = Math.abs(tipDeflection(u.x, p.grid));
  const theory = timoshenkoTip(nx, 8, 8);
  return { error: Math.abs(deflection - theory) / theory, deflection };
}

describe("solid cantilever deflection", () => {
  const sizes = [16, 24, 32];
  const results = sizes.map(tip);

  it("is within 5% of Timoshenko theory (G2.6)", () => {
    for (let i = 0; i < results.length; i++) {
      expect(results[i]!.error, `nx=${sizes[i]} error=${results[i]!.error}`).toBeLessThan(0.05);
    }
  });

  it("converges monotonically under refinement (G2.7)", () => {
    for (let i = 1; i < results.length; i++) {
      expect(results[i]!.error).toBeLessThan(results[i - 1]!.error);
    }
  });
});
