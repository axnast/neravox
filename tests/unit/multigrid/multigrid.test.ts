import { describe, expect, it } from "vitest";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { MultigridHierarchy, spectralRadius } from "../../../src/solver/multigrid/hierarchy.ts";
import { GalerkinOperator } from "../../../src/solver/multigrid/galerkin.ts";
import { buildTransfer } from "../../../src/solver/multigrid/transfers.ts";
import { buildMesh } from "../../../src/core/mesh.ts";
import { nodeIndex } from "../../../src/core/grid.ts";
import { ElementScatterOperator } from "../../../src/fem/cpu/elementScatter.ts";
import { pcg } from "../../../src/solver/cg.ts";
import { denseSolve } from "../../../src/solver/dense.ts";

function uniform(problem: ReturnType<typeof cantilever3D>) {
  const mg = new MultigridHierarchy(
    problem.mesh,
    problem.fixed,
    problem.Emin,
    problem.penal,
    problem.h,
  );
  mg.setDensity(new Float64Array(problem.mesh.nElem).fill(1));
  return mg;
}

function residual(
  mg: MultigridHierarchy,
  b: Float64Array,
  x: Float64Array,
  t: Float64Array,
): number {
  mg.vcycle(0, b, x);
  mg.levels[0]!.op.apply(x, t);
  let s = 0;
  for (let i = 0; i < b.length; i++) {
    const r = b[i]! - t[i]!;
    s += r * r;
  }
  return Math.sqrt(s);
}

describe("multigrid transfers", () => {
  it("reproduces a linear field on prolongation (constants and linears exact)", () => {
    const fine = buildMesh({ nx: 8, ny: 8, nz: 8 });
    const coarse = buildMesh({ nx: 4, ny: 4, nz: 4 });
    const transfer = buildTransfer(fine, coarse);
    const c = new Float64Array(transfer.coarseDof);
    for (let k = 0; k <= coarse.nz; k++) {
      for (let j = 0; j <= coarse.ny; j++) {
        for (let i = 0; i <= coarse.nx; i++) {
          const n = nodeIndex(coarse, i, j, k);
          // Sample the fine-coordinate linear field at the coarse nodes.
          c[3 * n] = 2 * i;
          c[3 * n + 1] = 2 * j;
          c[3 * n + 2] = 2 * k;
        }
      }
    }
    const f = new Float64Array(transfer.fineDof);
    transfer.prolong(c, f);
    for (let k = 0; k <= fine.nz; k++) {
      for (let j = 0; j <= fine.ny; j++) {
        for (let i = 0; i <= fine.nx; i++) {
          const n = nodeIndex(fine, i, j, k);
          expect(f[3 * n]!).toBeCloseTo(i, 12);
          expect(f[3 * n + 1]!).toBeCloseTo(j, 12);
          expect(f[3 * n + 2]!).toBeCloseTo(k, 12);
        }
      }
    }
  });

  it("restriction is the scaled adjoint of prolongation (R = Pᵀ/8)", () => {
    const fine = buildMesh({ nx: 4, ny: 4, nz: 4 });
    const coarse = buildMesh({ nx: 2, ny: 2, nz: 2 });
    const transfer = buildTransfer(fine, coarse);
    // <P c, f> = 8 <c, R f> for the full-weighting pair.
    const c = new Float64Array(transfer.coarseDof);
    const f = new Float64Array(transfer.fineDof);
    for (let i = 0; i < c.length; i++) c[i] = Math.sin(i * 0.3);
    for (let i = 0; i < f.length; i++) f[i] = Math.cos(i * 0.2);
    const pc = new Float64Array(transfer.fineDof);
    transfer.prolong(c, pc);
    const rf = new Float64Array(transfer.coarseDof);
    transfer.restrict(f, rf);
    let lhs = 0;
    let rhs = 0;
    for (let i = 0; i < pc.length; i++) lhs += pc[i]! * f[i]!;
    for (let i = 0; i < rf.length; i++) rhs += c[i]! * rf[i]!;
    expect(lhs).toBeCloseTo(8 * rhs, 10);
  });
});

describe("Galerkin coarse operator", () => {
  it("is symmetric and positive definite on the coarse space", () => {
    const p = cantilever3D(8, 8, 8);
    const mg = uniform(p);
    const coarse = mg.levels[1]!.op as GalerkinOperator;
    const n = coarse.nDof;
    const m = coarse.dense();
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        expect(Math.abs(m[i * n + j]! - m[j * n + i]!)).toBeLessThan(1e-9);
      }
    }
    // SPD: xᵀ A_c x > 0 for a few random directions.
    for (let trial = 0; trial < 5; trial++) {
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) x[i] = Math.sin(i * (trial + 1) * 0.7);
      const ax = new Float64Array(n);
      coarse.apply(x, ax);
      let quad = 0;
      for (let i = 0; i < n; i++) quad += x[i]! * ax[i]!;
      expect(quad).toBeGreaterThan(0);
    }
  });

  it("coarse operator is variationally consistent: A_c = R A_f P", () => {
    const p = cantilever3D(4, 4, 4);
    const mg = uniform(p);
    const fine = mg.levels[0]!.op;
    const coarse = mg.levels[1]!.op as GalerkinOperator;
    const transfer = mg.levels[0]!.transfer!;
    const n = coarse.nDof;
    // Fixed coarse DOFs are identity rows in A_c; A_c zeroes them before P.
    const coarseFixed = new Uint8Array(n);
    for (let k = 0; k <= 2; k++) {
      for (let j = 0; j <= 2; j++) {
        for (let i = 0; i <= 2; i++) {
          const fn = nodeIndex(p.grid, 2 * i, 2 * j, 2 * k);
          const cn = nodeIndex(mg.levels[1]!.mesh, i, j, k);
          for (let d = 0; d < 3; d++) coarseFixed[3 * cn + d] = p.fixed[3 * fn + d]!;
        }
      }
    }
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = coarseFixed[i] ? 0 : Math.cos(i * 0.4);
    const ax = new Float64Array(n);
    coarse.apply(x, ax);
    const pf = new Float64Array(fine.nDof);
    transfer.prolong(x, pf);
    const afp = new Float64Array(fine.nDof);
    fine.apply(pf, afp);
    const rafp = new Float64Array(n);
    transfer.restrict(afp, rafp);
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      if (coarseFixed[i]) continue;
      num += (ax[i]! - rafp[i]!) ** 2;
      den += rafp[i]! ** 2;
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-12);
  });
});

describe("multigrid V-cycle (G4.1)", () => {
  it("rejects incompatible grids instead of coarsening odd sizes silently", () => {
    const p = cantilever3D(3, 3, 3);
    expect(() => new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h)).toThrow(
      /powers of two/,
    );
  });

  it("converges with rho <= 0.20 at 32^3 on uniform density", () => {
    const p = cantilever3D(32, 32, 32);
    const mg = uniform(p);
    const x = new Float64Array(p.mesh.nDof);
    const t = new Float64Array(p.mesh.nDof);
    const res: number[] = [];
    for (let k = 1; k <= 20; k++) res.push(residual(mg, p.loads, x, t));
    const ratios: number[] = [];
    for (let k = 5; k <= 20; k++) {
      if (res[k - 1]! > 1e-12 && res[k - 2]! > 1e-12) ratios.push(res[k - 1]! / res[k - 2]!);
    }
    const rho = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    expect(rho).toBeLessThanOrEqual(0.2);
  }, 600_000);

  it("MG-PCG matches a dense solve on 4x4x4", () => {
    const p = cantilever3D(4, 4, 4);
    const mg = uniform(p);
    const op = mg.levels[0]!.op;
    const result = pcg(op, p.loads, mg, { tolerance: 1e-12, maxIterations: 100 });
    expect(result.converged).toBe(true);
    const exact = denseSolve((op as ElementScatterOperator).dense(), p.loads, p.mesh.nDof);
    let num = 0;
    let den = 0;
    for (let i = 0; i < p.mesh.nDof; i++) {
      num += (result.x[i]! - exact[i]!) ** 2;
      den += exact[i]! ** 2;
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-9);
  });

  it("does not inject a correction on the fixed boundary", () => {
    const p = cantilever3D(8, 8, 8);
    const mg = uniform(p);
    const r = new Float64Array(p.mesh.nDof);
    for (let i = 0; i < r.length; i++) r[i] = p.fixed[i] ? 0 : Math.sin(i * 0.37);
    const out = new Float64Array(p.mesh.nDof);
    mg.apply(r, out);
    for (let i = 0; i < out.length; i++) {
      if (p.fixed[i]) expect(Math.abs(out[i]!)).toBeLessThan(1e-14);
    }
  });

  it("maps fixed nodes to the original fine mesh at levels >= 2", () => {
    const p = cantilever3D(8, 8, 8);
    const fixed = p.fixed.slice();
    // Fine node (4,4,4) is free in the cantilever; level 2's (1,1,1) is the
    // same point. The old 2*i mapping looked at fine (2,2,2) and missed it.
    const fineNode = nodeIndex(p.grid, 4, 4, 4);
    for (let c = 0; c < 3; c++) fixed[3 * fineNode + c] = 1;
    const mg = new MultigridHierarchy(p.mesh, fixed, p.Emin, p.penal, p.h);
    const coarseNode = nodeIndex(mg.levels[2]!.mesh, 1, 1, 1);
    for (let c = 0; c < 3; c++) expect(mg.levels[2]!.fixed[3 * coarseNode + c]).toBe(1);
  });

  it("reuses the spectral estimate until the density actually moves", () => {
    const p = cantilever3D(16, 16, 16);
    const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h);
    const n = p.mesh.nElem;
    mg.setDensity(new Float64Array(n).fill(1));
    const afterFirst = mg.spectralEstimates;
    expect(afterFirst).toBe(mg.levels.length);

    // A tiny change reuses the weights: no power iterations, same weights.
    const level0 = mg.levels[0]!;
    const weightsBefore = level0.weights.slice();
    mg.setDensity(new Float64Array(n).fill(0.9995));
    expect(mg.spectralEstimates).toBe(afterFirst);
    expect(level0.weights).toEqual(weightsBefore);

    // A real redistribution re-estimates.
    const moved = new Float64Array(n);
    for (let e = 0; e < n; e++) moved[e] = e % 2 === 0 ? 0.2 : 0.9;
    mg.setDensity(moved);
    expect(mg.spectralEstimates).toBeGreaterThan(afterFirst);
  }, 60_000);

  it("spectral estimate is an upper bound on the true largest eigenvalue", () => {
    // Regression for the 64³ divergence: the Chebyshev interval must cover
    // λmax(D⁻¹A). Power iteration approaches it from below, so the 5% margin is
    // what makes the estimate safe; without it this test's lower bound fails.
    const p = cantilever3D(16, 16, 16);
    const mg = uniform(p);
    const level = mg.levels[0]!;
    const estimate = spectralRadius(level.op, level.diag);

    const n = level.op.nDof;
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.sin(i * 0.37) + 0.3 * Math.cos(i * 0.11);
    const t = new Float64Array(n);
    const w = new Float64Array(n);
    let reference = 1;
    for (let k = 0; k < 100; k++) {
      level.op.apply(v, t);
      let s = 0;
      for (let i = 0; i < n; i++) {
        w[i] = t[i]! / level.diag[i]!;
        s += w[i]! * w[i]!;
      }
      const norm = Math.sqrt(s);
      for (let i = 0; i < n; i++) v[i] = w[i]! / norm;
      reference = norm;
    }

    expect(estimate).toBeGreaterThanOrEqual(reference);
    expect(estimate).toBeLessThanOrEqual(reference * 1.1);
  }, 60_000);
});
