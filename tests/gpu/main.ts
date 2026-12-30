/** In-browser GPU parity harness. Results land on globalThis.__gpuResult. */

import { hex8Ke } from "../../src/core/hex8.ts";
import { ElementScatterOperator } from "../../src/fem/cpu/elementScatter.ts";
import { cantilever3D } from "../../src/fem/problems/cantilever.ts";
import { probeDevice } from "../../src/gpu/device.ts";
import { GpuOperator } from "../../src/gpu/operator.ts";
import { GpuPcg } from "../../src/gpu/cg.ts";
import { pcg } from "../../src/solver/cg.ts";
import { optimize3d } from "../../src/fem/simp3d.ts";
import { optimizeGpu } from "../../src/gpu/simp.ts";
import { createPcgPipelines } from "../../src/gpu/pipelines/pcg.ts";
import { createStorage, createUniform, readF32 } from "../../src/gpu/buffers.ts";

interface GpuResult {
  ok: boolean;
  error?: string;
  adapter?: string;
  fallback?: boolean;
  /** True when running on the software adapter (`?software=1`). */
  software?: boolean;
  /** True when the 64³ matvec timing (G3.4) was skipped. */
  timingSkipped?: boolean;
  matvec?: { relative: number; cpuMs: number; gpuMs: number; speedup: number; elements: number };
  dot?: { value: number; expected: number; relative: number };
  repeated?: Array<{ run: number; relative: number; residual: number; iterations: number }>;
  solve?: {
    relative: number;
    residual: number;
    iterations: number;
    cpuResidual: number;
    debugScalars?: number[];
  };
  design?: {
    relative: number;
    solidVoidAgree: number;
    maxDelta: number;
    cpu: number;
    gpu: number;
    /** Per-iteration compliance delta vs the CPU trajectory, for divergence hunts. */
    trajectory?: Array<{ iteration: number; complianceRel: number; cg: number }>;
  };
  second?: {
    adapter: string;
    matvecRelative: number;
    solveRelative: number;
    residual: number;
  } | null;
}

/**
 * `?software=1` runs the parity gates only. G3.4 measures 64³ matvec wall time,
 * which on a CPU-emulated adapter measures the emulator rather than the design;
 * running it would also take longer than any sane CI timeout. The parity gates
 * are the ones that mean something there: they prove the kernels compile and
 * agree with the f64 reference on this driver stack.
 */
const SOFTWARE = new URLSearchParams(location.search).has("software");

function random(n: number): Float64Array {
  let seed = 987654321;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    seed = (1103515245 * seed + 12345) & 0x7fffffff;
    out[i] = seed / 0x7fffffff - 0.5;
  }
  return out;
}

function relative(a: Float64Array | Float32Array, b: Float64Array | Float32Array): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i]! - b[i]!) ** 2;
    den += b[i]! ** 2;
  }
  return Math.sqrt(num / den);
}

async function run(): Promise<GpuResult> {
  const probe = await probeDevice();
  if (!probe.ok) return { ok: false, error: probe.message };
  const { device, report } = probe;
  const adapter = [report.adapter.vendor, report.adapter.architecture].filter(Boolean).join(" · ");
  const errors: string[] = [];
  (
    device as GPUDevice & { addEventListener?: (t: string, f: (e: Event) => void) => void }
  ).addEventListener?.("uncapturederror", (event) =>
    errors.push(String((event as GPUUncapturedErrorEvent).error?.message ?? event)),
  );
  (globalThis as typeof globalThis & { __gpuErrors?: string[] }).__gpuErrors = errors;

  // --- G3.1: small-grid parity ------------------------------------------------
  const p = cantilever3D(4, 3, 3);
  const ke = hex8Ke();
  const rho = new Float32Array(p.mesh.nElem).fill(0.3);
  const u = Float32Array.from(random(p.mesh.nDof));
  const cpu = new ElementScatterOperator(p.mesh, ke, p.fixed, p.Emin, p.penal);
  cpu.setDensity(rho);
  const expected = new Float64Array(p.mesh.nDof);
  cpu.apply(Float64Array.from(u), expected);

  const gpu = new GpuOperator(device, p.mesh, ke, p.fixed, p.Emin, p.penal);
  gpu.setDensity(rho);
  const actual = await gpu.apply(u);
  const matvecRelative = relative(actual, expected);

  // --- compensated dot: a long sum whose f32 terms cannot be added naively --
  // 1,048,576 terms of 1e-3 each: the true sum is 1048.576, and a plain f32
  // accumulator stalls around 512 because the running sum's ULP outgrows the
  // addend. The compensated kernel should land within 1e-5 relative.
  const dotN = 1 << 20;
  const dotA = createStorage(device, new Float32Array(dotN).fill(1e-3), "dot/a");
  const dotB = createStorage(device, new Float32Array(dotN).fill(1), "dot/b");
  const dotPartials = createStorage(device, new Float32Array(128), "dot/partials");
  const dotScalars = createStorage(
    device,
    new Float32Array(8),
    "dot/scalars",
    GPUBufferUsage.COPY_SRC,
  );
  const dotPipelines = createPcgPipelines(device);
  const dotParams = createUniform(device, Uint32Array.from([dotN, 64, 0, 0]), "dot/params");
  const finParams = createUniform(device, Uint32Array.from([64, 0, 0, 0]), "dot/fin");
  const dotGroup = device.createBindGroup({
    layout: dotPipelines.dot.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: dotParams } },
      { binding: 1, resource: { buffer: dotA } },
      { binding: 2, resource: { buffer: dotB } },
      { binding: 3, resource: { buffer: dotPartials } },
    ],
  });
  const finGroup = device.createBindGroup({
    layout: dotPipelines.finalize.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: finParams } },
      { binding: 1, resource: { buffer: dotPartials } },
      { binding: 2, resource: { buffer: dotScalars } },
    ],
  });
  const dotEnc = device.createCommandEncoder();
  const dp = dotEnc.beginComputePass();
  dp.setPipeline(dotPipelines.dot);
  dp.setBindGroup(0, dotGroup);
  dp.dispatchWorkgroups(64);
  dp.end();
  const fp = dotEnc.beginComputePass();
  fp.setPipeline(dotPipelines.finalize);
  fp.setBindGroup(0, finGroup);
  fp.dispatchWorkgroups(1);
  fp.end();
  device.queue.submit([dotEnc.finish()]);
  const dotValue = (await readF32(device, dotScalars, 1))[0]!;
  const dotExpected = dotN * 1e-3;
  const dotRelative = Math.abs(dotValue - dotExpected) / dotExpected;

  // --- G3.4: timing at 64^3, before the long PCG runs perturb the clocks ----
  let cpuMs = 0;
  let gpuMs = 0;
  const timingSkipped = SOFTWARE;
  if (!SOFTWARE) {
    const big = cantilever3D(64, 64, 64);
    const bigKe = hex8Ke();
    const bigRho = new Float32Array(big.mesh.nElem).fill(0.3);
    const bigU = new Float32Array(big.mesh.nDof).fill(0.1);
    const bigCpu = new ElementScatterOperator(big.mesh, bigKe, big.fixed, big.Emin, big.penal);
    bigCpu.setDensity(bigRho);
    const sink = new Float64Array(big.mesh.nDof);
    bigCpu.apply(Float64Array.from(bigU), sink);
    cpuMs = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      bigCpu.apply(Float64Array.from(bigU), sink);
      cpuMs = Math.min(cpuMs, performance.now() - t0);
    }
    const bigGpu = new GpuOperator(device, big.mesh, bigKe, big.fixed, big.Emin, big.penal);
    bigGpu.setDensity(bigRho);
    await bigGpu.apply(bigU); // warm up pipelines
    gpuMs = Infinity;
    for (let i = 0; i < 3; i++) {
      await device.queue.onSubmittedWorkDone();
      const t1 = performance.now();
      await bigGpu.apply(bigU);
      gpuMs = Math.min(gpuMs, performance.now() - t1);
    }
  }

  // --- G3.2: device-side PCG vs the f64 CPU reference ------------------------
  const diag64 = new Float64Array(p.mesh.nDof);
  cpu.diagonal(diag64);
  gpu.setDiagonal(Float32Array.from(diag64));
  const cpuSolve = pcg(cpu, Float64Array.from(p.loads), diag64, {
    tolerance: 1e-10,
    maxIterations: 1000,
  });
  const gpuSolve = await new GpuPcg(device, gpu, Float32Array.from(p.loads)).solve({
    tolerance: 1e-6,
    maxIterations: 1000,
  });
  const solveInfo = {
    relative: relative(gpuSolve.x, cpuSolve.x),
    residual: gpuSolve.residual,
    iterations: gpuSolve.iterations,
    cpuResidual: cpuSolve.residual,
    debugScalars: gpuSolve.debugScalars,
  };

  // --- repeated solves on one solver ----------------------------------------
  // The design loop calls `solve` 20 times on the same `GpuPcg` with the same
  // matrix. A solver that is correct once and wrong the third time is a
  // regression that G3.2 alone cannot see.
  const repeated: Array<{ run: number; relative: number; residual: number; iterations: number }> =
    [];
  {
    const repeat = new GpuPcg(device, gpu, Float32Array.from(p.loads));
    for (let run = 1; run <= 4; run++) {
      const result = await repeat.solve({ tolerance: 1e-6, maxIterations: 1000 });
      repeated.push({
        run,
        relative: relative(result.x, cpuSolve.x),
        residual: result.residual,
        iterations: result.iterations,
      });
    }
    repeat.destroy();
  }

  // --- G3.3: end-to-end design parity ---------------------------------------
  const designProblem = cantilever3D(16, 8, 8, 0.3);
  const cpuDesign = optimize3d(designProblem, { maxIterations: 20 });
  const designOp = new GpuOperator(
    device,
    designProblem.mesh,
    hex8Ke(),
    designProblem.fixed,
    designProblem.Emin,
    designProblem.penal,
  );
  // Trace the trajectory: when the two paths diverge, the first iteration
  // where compliance or change differs is the one to look at, and a single
  // final number cannot tell you that.
  const gpuHistory: Array<{ iteration: number; compliance: number; change: number; cg: number }> =
    [];
  const gpuDesign = await optimizeGpu(device, designOp, designProblem, 20, {
    onIteration: (record, cg) => {
      gpuHistory.push({
        iteration: record.iteration,
        compliance: record.compliance,
        change: record.change,
        cg,
      });
    },
  });
  const trajectoryDelta = cpuDesign.history.map((record, index) => {
    const gpuRecord = gpuHistory[index];
    if (!gpuRecord) return { iteration: record.iteration, complianceRel: NaN, cg: 0 };
    return {
      iteration: record.iteration,
      complianceRel: Math.abs(gpuRecord.compliance / record.compliance - 1),
      cg: gpuRecord.cg,
    };
  });
  let disagree = 0;
  let maxDelta = 0;
  for (let i = 0; i < cpuDesign.density.length; i++) {
    const a = gpuDesign.density[i]!;
    const b = cpuDesign.density[i]!;
    if (a > 0.5 !== b > 0.5) disagree++;
    maxDelta = Math.max(maxDelta, Math.abs(a - b));
  }
  const designInfo = {
    relative: Math.abs(gpuDesign.compliance - cpuDesign.compliance) / cpuDesign.compliance,
    solidVoidAgree: 1 - disagree / cpuDesign.density.length,
    maxDelta,
    cpu: cpuDesign.compliance,
    gpu: gpuDesign.compliance,
    trajectory: trajectoryDelta,
  };

  // --- G3.5: a second real adapter, if this machine exposes one --------------
  let second: GpuResult["second"] = null;
  const low = await probeDevice({ powerPreference: "low-power" });
  if (
    low.ok &&
    !low.report.isFallbackAdapter &&
    [low.report.adapter.vendor, low.report.adapter.architecture].join(" ") !==
      [report.adapter.vendor, report.adapter.architecture].join(" ")
  ) {
    const gpu2 = new GpuOperator(low.device, p.mesh, ke, p.fixed, p.Emin, p.penal);
    gpu2.setDensity(rho);
    const y2 = await gpu2.apply(u);
    gpu2.setDiagonal(Float32Array.from(diag64));
    const solve2 = await new GpuPcg(low.device, gpu2, Float32Array.from(p.loads)).solve({
      tolerance: 1e-5,
      maxIterations: 1000,
    });
    second = {
      adapter: [low.report.adapter.vendor, low.report.adapter.architecture].join(" · "),
      matvecRelative: relative(y2, expected),
      solveRelative: relative(solve2.x, cpuSolve.x),
      residual: solve2.residual,
    };
  }

  // The registered gates are used unchanged on both adapters. SwiftShader is a
  // different reduction order, but with compensated dots the parity holds
  // there too (measured 2026-12-30: residual 5.9e-6, design relative 1.0e-5).
  // G3.5 still requires a real second adapter; software does not close it.
  const ok =
    matvecRelative < 1e-5 &&
    dotRelative < 1e-5 &&
    solveInfo.relative < 1e-4 &&
    solveInfo.residual < 1e-5 &&
    designInfo.relative < 1e-3 &&
    designInfo.solidVoidAgree > 0.99;
  return {
    ok,
    adapter,
    fallback: report.isFallbackAdapter,
    software: SOFTWARE || report.isFallbackAdapter,
    timingSkipped,
    solve: solveInfo,
    design: designInfo,
    second,
    dot: { value: dotValue, expected: dotExpected, relative: dotRelative },
    repeated,
    matvec: timingSkipped
      ? undefined
      : {
          relative: matvecRelative,
          cpuMs,
          gpuMs,
          speedup: cpuMs / gpuMs,
          elements: 64 * 64 * 64,
        },
  };
}

const result = (await run().catch((error) => ({ ok: false, error: String(error) }))) as GpuResult;
(globalThis as typeof globalThis & { __gpuResult?: GpuResult }).__gpuResult = result;
document.getElementById("out")!.textContent = JSON.stringify(result, null, 2);
