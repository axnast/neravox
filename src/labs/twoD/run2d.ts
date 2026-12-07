/** The 88-line SIMP loop, transliterated with a direct solve. */

import { CONVERGENCE_CHANGE, DEFAULT_MAX_ITERATIONS } from "../../core/constants.ts";
import { buildConeFilter2D } from "../../sim/filter.ts";
import { elementEnergy, quad4Ke } from "./element2d.ts";
import type { Problem2D } from "./mesh2d.ts";
import { ocUpdate } from "../../sim/oc.ts";
import type { IterationRecord, Trajectory } from "../../sim/history.ts";
import { BandedMatrix } from "../../solver/banded.ts";

export interface Run2DOptions {
  maxIterations?: number;
  reverse?: boolean;
  onIteration?: (record: IterationRecord) => void;
}

function sum(array: Float64Array, reverse: boolean): number {
  let total = 0;
  if (reverse) for (let i = array.length - 1; i >= 0; i--) total += array[i]!;
  else for (let i = 0; i < array.length; i++) total += array[i]!;
  return total;
}

function bandWidth(edof: Int32Array): number {
  let bw = 0;
  for (let e = 0; e < edof.length / 8; e++) {
    for (let a = 0; a < 8; a++) {
      for (let b = 0; b < 8; b++) {
        bw = Math.max(bw, Math.abs(edof[e * 8 + a]! - edof[e * 8 + b]!));
      }
    }
  }
  return bw;
}

export function run2d(problem: Problem2D, options: Run2DOptions = {}): Trajectory {
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const reverse = options.reverse ?? false;
  const { nelx, nely, nElem, nDof, edof, fixed, loads, penal, Emin, ft, volfrac } = problem;
  // The sensitivity below is written for p=3 (x^(p-1) = x^2).
  if (penal !== 3) throw new Error(`run2d implements SIMP p=3; got penal=${penal}`);
  const ke = quad4Ke(problem.nu);
  const filter = buildConeFilter2D(nelx, nely, problem.rmin, reverse);
  const bw = bandWidth(edof);

  let x: Float64Array = new Float64Array(nElem).fill(volfrac);
  let xPhys: Float64Array = x.slice();
  const series: IterationRecord[] = [];
  let change = 1;
  let iteration = 0;
  let converged = false;

  while (change > CONVERGENCE_CHANGE && iteration < maxIterations) {
    iteration++;

    // --- finite element analysis -------------------------------------------
    const K = new BandedMatrix(nDof, bw);
    const stiffness = new Float64Array(nElem);
    for (let e = 0; e < nElem; e++) {
      const xe = xPhys[e]!;
      // x^3 written as x*x*x: deterministic across platforms, unlike Math.pow.
      const x2 = xe * xe;
      const eMod = Emin + x2 * xe * (1 - Emin);
      stiffness[e] = eMod;
      const base = e * 8;
      for (let a = 0; a < 8; a++) {
        const da = edof[base + a]!;
        const ka = a * 8;
        for (let b = 0; b < 8; b++) {
          const db = edof[base + b]!;
          if (da >= db) K.add(da, db, eMod * ke[ka + b]!);
        }
      }
    }
    for (let d = 0; d < nDof; d++) if (fixed[d]) K.setIdentity(d);
    const u = K.solve(loads);

    // --- objective and sensitivities ---------------------------------------
    const ce = new Float64Array(nElem);
    const ue = new Float64Array(8);
    for (let e = 0; e < nElem; e++) {
      for (let a = 0; a < 8; a++) ue[a] = u[edof[e * 8 + a]!]!;
      ce[e] = elementEnergy(ke, ue);
    }
    // The global compliance sum is the reduction we flip for the chaos probe.
    let c = 0;
    if (reverse) {
      for (let e = nElem - 1; e >= 0; e--) c += stiffness[e]! * ce[e]!;
    } else {
      for (let e = 0; e < nElem; e++) c += stiffness[e]! * ce[e]!;
    }

    const dc = new Float64Array(nElem);
    for (let e = 0; e < nElem; e++) {
      const xe = xPhys[e]!;
      dc[e] = -penal * (1 - Emin) * xe * xe * ce[e]!;
    }
    const dv = filter.volumeSensitivity(ft);
    const dcf = filter.sensitivity(dc, x, ft);

    // --- optimality criteria -----------------------------------------------
    const updated = ocUpdate(x, dcf, dv, filter, ft, volfrac, { reverse });
    x = updated.x;
    xPhys = updated.xPhys;
    change = updated.change;

    const volume = sum(xPhys, reverse) / nElem;
    const record: IterationRecord = {
      iteration,
      compliance: c,
      volume,
      change,
      lambda: updated.lambda,
      bisections: updated.bisections,
    };
    series.push(record);
    options.onIteration?.(record);

    if (change <= CONVERGENCE_CHANGE) converged = true;
  }

  return { problem: problem.name, iterations: series.length, series, density: xPhys, converged };
}

/** Terminal density plot: row 1 at the top, as in the reference's imagesc. */
export function asciiDensity(density: Float64Array, nelx: number, nely: number): string {
  const lines: string[] = [];
  for (let j = 0; j < nely; j++) {
    let line = "";
    for (let i = 0; i < nelx; i++) {
      const v = density[i * nely + j]!;
      line += v > 0.5 ? "#" : v > 0.1 ? "+" : ".";
    }
    lines.push(line);
  }
  return lines.join("\n");
}
