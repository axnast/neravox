/** End-to-end SIMP driven by the GPU operator and device-side PCG. */

import { hex8Ke } from "../core/hex8.ts";
import { MOVE_LIMIT } from "../core/constants.ts";
import { AbortError, throwIfAborted } from "../core/abort.ts";
import { ElementScatterOperator } from "../fem/cpu/elementScatter.ts";
import { StencilFilter3D } from "../fem/filter3d.ts";
import type { Problem3D } from "../fem/problems/cantilever.ts";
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
import type { GpuOperator } from "./operator.ts";
import { GpuPcg } from "./cg.ts";

export interface GpuSimpOptions {
  /** Heaviside projection with β-continuation. Omit for the unprojected run. */
  projection?: { betas?: readonly number[]; iterationsPerBeta?: number; eta?: number };
  /** Passive regions, prescribed after projection. */
  passive?: PassiveMask;
  /** Symmetry planes, mirrored into the design variables before filtering. */
  symmetry?: readonly Axis[];
  /** Starting design; defaults to a uniform field at `volfrac`. */
  initialDensity?: Float64Array;
  /** Relative PCG tolerance. f32 needs a looser target than the f64 reference. */
  tolerance?: number;
  cgMaxIterations?: number;
  /** Polled between design iterations and PCG chunks; throws `AbortError`. */
  signal?: AbortSignal;
  onIteration?: (record: IterationRecord, cgIterations: number) => void;
}

export interface GpuSimpResult {
  compliance: number;
  volume: number;
  density: Float64Array;
  iterations: number;
  /** Largest PCG residual over the run; f32 CG can stall above its target. */
  worstResidual: number;
  history: IterationRecord[];
}

/**
 * The GPU path mirrors `optimize3d`'s update rule exactly, so a design produced
 * here is the design the CPU driver would produce at the same settings. The
 * solve is the only part that is different (f32, device-side).
 */
export async function optimizeGpu(
  device: GPUDevice,
  op: GpuOperator,
  problem: Problem3D,
  maxIterations: number,
  options: GpuSimpOptions = {},
): Promise<GpuSimpResult> {
  const ke = hex8Ke(problem.h, problem.nu);
  const cpu = new ElementScatterOperator(
    problem.mesh,
    ke,
    problem.fixed,
    problem.Emin,
    problem.penal,
  );
  const filter = new StencilFilter3D(problem.grid, problem.rmin);
  const nElem = problem.mesh.nElem;
  const betas = options.projection?.betas ?? CONTINUATION_BETAS;
  const iterationsPerBeta = options.projection?.iterationsPerBeta ?? 12;
  const eta = options.projection?.eta ?? 0.5;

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

  const dc = new Float64Array(nElem);
  const ue = new Float64Array(24);
  const diag64 = new Float64Array(problem.mesh.nDof);
  const loads32 = Float32Array.from(problem.loads);
  const history: IterationRecord[] = [];

  let proj: Projection | null = null;
  let beta = 0;
  let compliance = 0;
  let volume = problem.volfrac;
  let iterations = 0;
  let worstResidual = 0;

  // One solver for the whole run: its buffers, uniform parameters and pipeline
  // set are allocated once and reused every design iteration. The operator is
  // caller-owned and outlives this call.
  const pcg = new GpuPcg(device, op, loads32);
  try {
    for (let iteration = 1; iteration <= maxIterations; iteration++) {
      throwIfAborted(options.signal);
      iterations = iteration;
      if (options.projection) {
        const target = betaAt(iteration, betas, iterationsPerBeta);
        if (target !== beta) {
          beta = target;
          proj = heaviside(beta, eta);
        }
        xPhys = proj!.forward(xFilt);
      } else if (options.passive) {
        xPhys = xFilt.slice();
      }
      if (options.passive) applyPassive(xPhys, options.passive);

      compliance = 0;
      cpu.setDensity(xPhys);
      cpu.diagonal(diag64);
      op.setDensity(xPhys);
      op.setDiagonal(Float32Array.from(diag64));

      const solve = await pcg.solve({
        tolerance: options.tolerance ?? 1e-4,
        maxIterations: options.cgMaxIterations ?? 2000,
        chunk: 8,
        signal: options.signal,
      });
      if (solve.cancelled) throw new AbortError();
      // f32 CG can stall above the target without defect correction; the design
      // parity gate judges the final compliance, so keep going and record it.
      worstResidual = Math.max(worstResidual, solve.residual);
      const u = solve.x;

      for (let e = 0; e < nElem; e++) {
        for (let a = 0; a < 24; a++) ue[a] = u[problem.mesh.edof[e * 24 + a]!]!;
        let ce = 0;
        for (let a = 0; a < 24; a++) {
          let row = 0;
          for (let b = 0; b < 24; b++) row += ke[a * 24 + b]! * ue[b]!;
          ce += row * ue[a]!;
        }
        const r = xPhys[e]!;
        compliance += (problem.Emin + r * r * r * (1 - problem.Emin)) * ce;
        dc[e] = -problem.penal * (1 - problem.Emin) * r * r * ce;
      }
      let dProj: Float64Array | null = null;
      if (proj) {
        dProj = proj.derivative(xFilt);
        for (let e = 0; e < nElem; e++) dc[e] = dc[e]! * dProj[e]!;
      }
      const dcf = filter.sensitivity(dc, x, 2);
      const dv = dProj ? filter.sensitivity(dProj, x, 2) : filter.volumeSensitivity(2);
      const updated = ocUpdate(x, dcf, dv, filter, 2, problem.volfrac, {
        projection: proj ?? undefined,
        volumeTolerance: proj ? 1e-4 : 0,
        moveLimit: proj ? Math.min(MOVE_LIMIT, 1 / beta) : MOVE_LIMIT,
        relaxation: proj ? 0.5 : 1,
        passive: options.passive,
        symmetry: options.symmetry
          ? { grid: problem.grid, axes: options.symmetry, map: symmetryMap }
          : undefined,
      });
      x = updated.x;
      xFilt = updated.filtered;
      xPhys = updated.xPhys;

      let sum = 0;
      for (let e = 0; e < nElem; e++) sum += xPhys[e]!;
      volume = sum / nElem;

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
      options.onIteration?.(record, solve.iterations);
      if (updated.change <= 0.01) break;
    }
  } finally {
    pcg.destroy();
  }

  return { compliance, volume, density: xPhys, iterations, worstResidual, history };
}
