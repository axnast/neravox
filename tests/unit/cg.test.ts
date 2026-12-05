import { describe, expect, it } from "vitest";
import { hex8Ke } from "../../src/core/hex8.ts";
import { ElementScatterOperator } from "../../src/fem/cpu/elementScatter.ts";
import { cantilever3D } from "../../src/fem/problems/cantilever.ts";
import { dot } from "../../src/fem/operator.ts";
import { pcg } from "../../src/solver/cg.ts";
import { denseSolve } from "../../src/solver/dense.ts";

function small(problem: ReturnType<typeof cantilever3D>) {
  const ke = hex8Ke();
  const op = new ElementScatterOperator(
    problem.mesh,
    ke,
    problem.fixed,
    problem.Emin,
    problem.penal,
  );
  const diag = new Float64Array(problem.mesh.nDof);
  op.diagonal(diag);
  return { op, diag, dense: op.dense() };
}

describe("Jacobi-PCG", () => {
  it("matches a dense solve on 3x3x3 (G2.4)", () => {
    const p = cantilever3D(3, 3, 3);
    const { op, diag, dense } = small(p);
    const result = pcg(op, p.loads, diag, { tolerance: 1e-12, maxIterations: 1000 });
    expect(result.converged).toBe(true);
    const exact = denseSolve(dense, p.loads, p.mesh.nDof);
    let num = 0;
    let den = 0;
    for (let i = 0; i < p.mesh.nDof; i++) {
      num += (result.x[i]! - exact[i]!) ** 2;
      den += exact[i]! ** 2;
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-9);
    expect(result.iterations).toBeLessThan(p.mesh.nDof);
  });

  it("matches a dense solve on 4x3x3 (G2.4)", () => {
    const p = cantilever3D(4, 3, 3);
    const { op, diag, dense } = small(p);
    const result = pcg(op, p.loads, diag, { tolerance: 1e-12, maxIterations: 1000 });
    const exact = denseSolve(dense, p.loads, p.mesh.nDof);
    let num = 0;
    let den = 0;
    for (let i = 0; i < p.mesh.nDof; i++) {
      num += (result.x[i]! - exact[i]!) ** 2;
      den += exact[i]! ** 2;
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-9);
    expect(result.iterations).toBeLessThan(p.mesh.nDof);
  });

  it("keeps fixed DOFs at zero and reports a measured residual", () => {
    const p = cantilever3D(3, 3, 3);
    const { op, diag } = small(p);
    const result = pcg(op, p.loads, diag, { tolerance: 1e-10 });
    for (let d = 0; d < p.mesh.nDof; d++) if (p.fixed[d]) expect(result.x[d]!).toBe(0);
    const ku = new Float64Array(p.mesh.nDof);
    op.apply(result.x, ku);
    let s = 0;
    for (let i = 0; i < p.mesh.nDof; i++) s += (p.loads[i]! - ku[i]!) ** 2;
    const measured = Math.sqrt(s) / Math.sqrt(dot(p.loads, p.loads));
    expect(Math.abs(measured - result.residual)).toBeLessThan(1e-14);
  });

  it("sets converged from the final recomputed true residual", () => {
    const p = cantilever3D(3, 3, 3);
    const { op, diag } = small(p);
    const tolerance = 1e-10;
    const result = pcg(op, p.loads, diag, { tolerance, maxIterations: 1000 });
    expect(result.converged).toBe(result.residual < tolerance);
  });

  it("is not converged when no iterations are allowed", () => {
    const p = cantilever3D(3, 3, 3);
    const { op, diag } = small(p);
    const result = pcg(op, p.loads, diag, { tolerance: 1e-10, maxIterations: 0 });
    expect(result.converged).toBe(false);
    expect(result.residual).toBe(1);
  });
});
