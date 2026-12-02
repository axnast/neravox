/** 3D SIMP driver: matrix-free PCG + density filter + shared OC update. */

import { hex8Ke, sparseKe } from "../core/hex8.ts";
import { ElementScatterOperator } from "./cpu/elementScatter.ts";
import { StencilFilter3D } from "./filter3d.ts";
import type { Problem3D } from "./problems/cantilever.ts";
import { pcg } from "../solver/cg.ts";
import { MultigridHierarchy } from "../solver/multigrid/hierarchy.ts";
import { ocUpdate } from "../sim/oc.ts";
import type { IterationRecord } from "../sim/history.ts";

export interface Simp3dOptions {
  maxIterations?: number;
  cgTolerance?: number;
  cgMaxIterations?: number;
  /** Use a geometric-multigrid preconditioner instead of the Jacobi diagonal. */
  multigrid?: boolean;
  onIteration?: (record: IterationRecord, cgIterations: number) => void;
}

export interface Simp3dResult {
  history: IterationRecord[];
  density: Float64Array;
  compliance: number;
  volume: number;
  cgIterations: number;
  converged: boolean;
  ms: number;
  operator: ElementScatterOperator;
}

export function optimize3d(problem: Problem3D, options: Simp3dOptions = {}): Simp3dResult {
  const started = performance.now();
  const maxIterations = options.maxIterations ?? 100;
  const cgTolerance = options.cgTolerance ?? 1e-10;
  const cgMaxIterations = options.cgMaxIterations ?? 1500;
  const ke = hex8Ke(problem.h, problem.nu);
  const sk = sparseKe(ke);
  const operator = new ElementScatterOperator(
    problem.mesh,
    ke,
    problem.fixed,
    problem.Emin,
    problem.penal,
  );
  const filter = new StencilFilter3D(problem.grid, problem.rmin);
  const nElem = problem.mesh.nElem;
  const mg = options.multigrid
    ? new MultigridHierarchy(problem.mesh, problem.fixed, problem.Emin, problem.penal, problem.h)
    : null;

  let x: Float64Array = new Float64Array(nElem).fill(problem.volfrac);
  let xPhys: Float64Array = filter.forward(x);
  const diag = new Float64Array(problem.mesh.nDof);
  const ce = new Float64Array(nElem);
  const dc = new Float64Array(nElem);
  const tmp = new Float64Array(24);
  const history: IterationRecord[] = [];
  let compliance = 0;
  let finalVolume = problem.volfrac;
  let cgIterations = 0;
  let converged = false;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    operator.setDensity(xPhys);
    operator.diagonal(diag);
    if (mg) mg.setDensity(xPhys);
    const solve = pcg(operator, problem.loads, mg ?? diag, {
      maxIterations: cgMaxIterations,
      tolerance: cgTolerance,
    });
    if (!solve.converged) throw new Error(`CG failed to converge at design iteration ${iteration}`);
    cgIterations = solve.iterations;
    const u = solve.x;

    for (let e = 0; e < nElem; e++) {
      const base = e * 24;
      tmp.fill(0);
      for (let n = 0; n < sk.values.length; n++) {
        const row = sk.rows[n]!;
        tmp[row] = tmp[row]! + sk.values[n]! * u[problem.mesh.edof[base + sk.cols[n]!]!]!;
      }
      let energy = 0;
      for (let a = 0; a < 24; a++) energy += tmp[a]! * u[problem.mesh.edof[base + a]!]!;
      ce[e] = energy;
    }

    compliance = 0;
    for (let e = 0; e < nElem; e++) {
      const r = xPhys[e]!;
      compliance += (problem.Emin + r * r * r * (1 - problem.Emin)) * ce[e]!;
      dc[e] = -problem.penal * (1 - problem.Emin) * r * r * ce[e]!;
    }
    const dcf = filter.sensitivity(dc, x, 2);
    const dv = filter.volumeSensitivity(2);
    const updated = ocUpdate(x, dcf, dv, filter, 2, problem.volfrac);
    x = updated.x;
    xPhys = updated.xPhys;

    let volume = 0;
    for (let e = 0; e < nElem; e++) volume += xPhys[e]!;
    volume /= nElem;
    finalVolume = volume;

    const record: IterationRecord = {
      iteration,
      compliance,
      volume,
      change: updated.change,
      lambda: updated.lambda,
      bisections: updated.bisections,
    };
    history.push(record);
    options.onIteration?.(record, cgIterations);
    if (updated.change <= 0.01) {
      converged = true;
      break;
    }
  }

  return {
    history,
    density: xPhys,
    compliance,
    volume: finalVolume,
    cgIterations,
    converged,
    ms: Math.round(performance.now() - started),
    operator,
  };
}
