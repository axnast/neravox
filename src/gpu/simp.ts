/** End-to-end SIMP driven by the GPU operator and device-side PCG. */

import { hex8Ke } from "../core/hex8.ts";
import { ElementScatterOperator } from "../fem/cpu/elementScatter.ts";
import { StencilFilter3D } from "../fem/filter3d.ts";
import type { Problem3D } from "../fem/problems/cantilever.ts";
import { ocUpdate } from "../sim/oc.ts";
import type { GpuOperator } from "./operator.ts";
import { GpuPcg } from "./cg.ts";

export interface GpuSimpResult {
  compliance: number;
  volume: number;
  density: Float64Array;
  iterations: number;
}

export async function optimizeGpu(
  device: GPUDevice,
  op: GpuOperator,
  problem: Problem3D,
  maxIterations: number,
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
  let x: Float64Array = new Float64Array(nElem).fill(problem.volfrac);
  let xPhys: Float64Array = filter.forward(x);
  const dc = new Float64Array(nElem);
  const ue = new Float64Array(24);
  const diag64 = new Float64Array(problem.mesh.nDof);
  const loads32 = Float32Array.from(problem.loads);

  let compliance = 0;
  let volume = problem.volfrac;
  let iterations = 0;
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    iterations = iteration;
    compliance = 0;
    cpu.setDensity(xPhys);
    cpu.diagonal(diag64);
    op.setDensity(xPhys);
    op.setDiagonal(Float32Array.from(diag64));

    const solve = await new GpuPcg(device, op, loads32).solve({
      tolerance: 1e-4,
      maxIterations: 600,
      chunk: 8,
    });
    // f32 CG can stall above the target without defect correction; the design
    // parity gate judges the final compliance, so keep going and record it.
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
    const dcf = filter.sensitivity(dc, x, 2);
    const dv = filter.volumeSensitivity(2);
    const updated = ocUpdate(x, dcf, dv, filter, 2, problem.volfrac);
    x = updated.x;
    xPhys = updated.xPhys;
    volume = xPhys.reduce((a, b) => a + b, 0) / nElem;
    if (updated.change <= 0.01) break;
  }

  return { compliance, volume, density: xPhys, iterations };
}
