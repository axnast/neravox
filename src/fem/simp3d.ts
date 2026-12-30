/** 3D SIMP driver: matrix-free PCG + density filter + shared OC update. */

import { hex8Ke, sparseKe } from "../core/hex8.ts";
import { throwIfAborted } from "../core/abort.ts";
import { MOVE_LIMIT } from "../core/constants.ts";
import { ElementScatterOperator } from "./cpu/elementScatter.ts";
import { StencilFilter3D } from "./filter3d.ts";
import type { Problem3D } from "./problems/cantilever.ts";
import { pcg } from "../solver/cg.ts";
import { MultigridHierarchy } from "../solver/multigrid/hierarchy.ts";
import { ocUpdate } from "../sim/oc.ts";
import { betaAt, CONTINUATION_BETAS, heaviside, type Projection } from "../sim/heaviside.ts";
import {
  applyPassive,
  applyPassiveDesign,
  checkPassiveVolume,
  type PassiveMask,
} from "../sim/passive.ts";
import { applySymmetry, buildSymmetryMap, type Axis, type SymmetryMap } from "../sim/symmetry.ts";
import type { IterationRecord } from "../sim/history.ts";

export interface ProjectionOptions {
  /** β schedule; defaults to the registered G5.1 continuation. */
  betas?: readonly number[];
  /** Design iterations per β. */
  iterationsPerBeta?: number;
  eta?: number;
}

export interface Simp3dOptions {
  maxIterations?: number;
  cgTolerance?: number;
  cgMaxIterations?: number;
  /** Use a geometric-multigrid preconditioner instead of the Jacobi diagonal. */
  multigrid?: boolean;
  /** Heaviside projection with β-continuation. Omit for the unprojected run. */
  projection?: ProjectionOptions;
  /** Relative volume tolerance inside the OC bisection; default 1e-4 when projecting. */
  volumeTolerance?: number;
  /** Passive regions, applied to the physical field after projection. */
  passive?: PassiveMask;
  /** Symmetry planes, mirrored into the design variables before filtering. */
  symmetry?: readonly Axis[];
  /** Additional right-hand sides; the objective is the sum over all cases. */
  loadCases?: readonly Float64Array[];
  /** Starting design; defaults to a uniform field at `volfrac`. */
  initialDensity?: Float64Array;
  /** Polled between design iterations; an aborted signal throws `AbortError`. */
  signal?: AbortSignal;
  onIteration?: (record: IterationRecord, cgIterations: number) => void;
}

export interface Simp3dResult {
  history: IterationRecord[];
  density: Float64Array;
  compliance: number;
  /** Per-load-case compliance of the returned design, when `loadCases` is set. */
  caseCompliances?: number[];
  volume: number;
  cgIterations: number;
  converged: boolean;
  ms: number;
  operator: ElementScatterOperator;
}

/** uᵀ k_e u for every element, into `out`. */
function elementEnergies(
  mesh: Problem3D["mesh"],
  sk: ReturnType<typeof sparseKe>,
  u: Float64Array,
  out: Float64Array,
  tmp: Float64Array,
): void {
  for (let e = 0; e < mesh.nElem; e++) {
    const base = e * 24;
    tmp.fill(0);
    for (let n = 0; n < sk.values.length; n++) {
      const row = sk.rows[n]!;
      tmp[row] = tmp[row]! + sk.values[n]! * u[mesh.edof[base + sk.cols[n]!]!]!;
    }
    let energy = 0;
    for (let a = 0; a < 24; a++) energy += tmp[a]! * u[mesh.edof[base + a]!]!;
    out[e] = out[e]! + energy;
  }
}

/**
 * Compliance of a finished design under each load case. Used to score a design
 * against cases it was not optimised for (G5.3).
 */
export function evaluateCompliance(
  problem: Problem3D,
  density: Float64Array,
  loadCases: readonly Float64Array[],
): number[] {
  const sk = sparseKe(hex8Ke(problem.h, problem.nu));
  const operator = new ElementScatterOperator(
    problem.mesh,
    hex8Ke(problem.h, problem.nu),
    problem.fixed,
    problem.Emin,
    problem.penal,
  );
  operator.setDensity(density);
  const diag = new Float64Array(problem.mesh.nDof);
  operator.diagonal(diag);
  const ce = new Float64Array(problem.mesh.nElem);
  const tmp = new Float64Array(24);
  return loadCases.map((load) => {
    const solve = pcg(operator, load, diag, { maxIterations: 5000, tolerance: 1e-10 });
    if (!solve.converged) throw new Error("CG failed while evaluating a load case");
    ce.fill(0);
    elementEnergies(problem.mesh, sk, solve.x, ce, tmp);
    let compliance = 0;
    for (let e = 0; e < ce.length; e++) {
      const r = density[e]!;
      compliance += (problem.Emin + r * r * r * (1 - problem.Emin)) * ce[e]!;
    }
    return compliance;
  });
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

  const betas = options.projection?.betas ?? CONTINUATION_BETAS;
  const iterationsPerBeta = options.projection?.iterationsPerBeta ?? 20;
  const eta = options.projection?.eta ?? 0.5;
  let projection: Projection | null = null;
  let beta = 0;

  let x: Float64Array = options.initialDensity
    ? Float64Array.from(options.initialDensity)
    : new Float64Array(nElem).fill(problem.volfrac);
  if (x.length !== nElem) throw new Error("initialDensity and mesh size differ");
  if (options.passive) {
    checkPassiveVolume(options.passive, problem.volfrac);
    applyPassiveDesign(x, options.passive);
  }
  if (options.symmetry) applySymmetry(x, problem.grid, options.symmetry);
  const symmetryMap: SymmetryMap | undefined = options.symmetry
    ? buildSymmetryMap(problem.grid, options.symmetry)
    : undefined;
  let xFilt: Float64Array = filter.forward(x);
  let xPhys: Float64Array = xFilt;
  if (options.passive) xPhys = applyPassive(xPhys.slice(), options.passive);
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
    throwIfAborted(options.signal);
    if (options.projection) {
      const target = betaAt(iteration, betas, iterationsPerBeta);
      if (target !== beta) {
        beta = target;
        projection = heaviside(beta, eta);
      }
      xPhys = projection!.forward(xFilt);
    } else if (options.passive) {
      xPhys = xFilt.slice();
    }
    if (options.passive) applyPassive(xPhys, options.passive);
    operator.setDensity(xPhys);
    operator.diagonal(diag);
    if (mg) mg.setDensity(xPhys);

    const loadCases = options.loadCases ?? [problem.loads];
    ce.fill(0);
    compliance = 0;
    cgIterations = 0;
    for (const load of loadCases) {
      const solve = pcg(operator, load, mg ?? diag, {
        maxIterations: cgMaxIterations,
        tolerance: cgTolerance,
        signal: options.signal,
      });
      if (!solve.converged) {
        // A cancelled solve returns early; that is not a CG failure.
        throwIfAborted(options.signal);
        throw new Error(`CG failed to converge at design iteration ${iteration}`);
      }
      cgIterations = Math.max(cgIterations, solve.iterations);
      elementEnergies(problem.mesh, sk, solve.x, ce, tmp);
    }

    for (let e = 0; e < nElem; e++) {
      const r = xPhys[e]!;
      compliance += (problem.Emin + r * r * r * (1 - problem.Emin)) * ce[e]!;
      dc[e] = -problem.penal * (1 - problem.Emin) * r * r * ce[e]!;
    }
    let dProj: Float64Array | null = null;
    if (projection) {
      dProj = projection.derivative(xFilt);
      for (let e = 0; e < nElem; e++) dc[e] = dc[e]! * dProj[e]!;
    }
    const dcf = filter.sensitivity(dc, x, 2);
    const dv = dProj ? filter.sensitivity(dProj, x, 2) : filter.volumeSensitivity(2);
    const updated = ocUpdate(x, dcf, dv, filter, 2, problem.volfrac, {
      projection: projection ?? undefined,
      volumeTolerance: projection ? (options.volumeTolerance ?? 1e-4) : 0,
      // A sharp projection is bistable across its transition band (width ≈ 2/β
      // in ρ̄); a large move can flip an element from void to solid in one step.
      moveLimit: projection ? Math.min(MOVE_LIMIT, 1 / beta) : MOVE_LIMIT,
      // Sharp projections are bistable across their transition band; the
      // undamped OC step settles into a period-2 limit cycle there.
      relaxation: projection ? 0.5 : 1,
      passive: options.passive,
      symmetry: options.symmetry
        ? { grid: problem.grid, axes: options.symmetry, map: symmetryMap }
        : undefined,
    });
    x = updated.x;
    xFilt = updated.filtered;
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
      beta: beta || undefined,
    };
    history.push(record);
    options.onIteration?.(record, cgIterations);
    if (updated.change <= 0.01) {
      converged = true;
      break;
    }
  }

  const caseCompliances = options.loadCases
    ? evaluateCompliance(problem, xPhys, options.loadCases)
    : undefined;

  return {
    history,
    density: xPhys,
    compliance,
    caseCompliances,
    volume: finalVolume,
    cgIterations,
    converged,
    ms: Math.round(performance.now() - started),
    operator,
  };
}
