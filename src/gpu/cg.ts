/** GPU PCG: all vector algebra and reductions stay on the device. */

import { createStorage, createUniform, readF32 } from "./buffers.ts";
import { assertDeviceAlive } from "./device.ts";
import type { GpuOperator } from "./operator.ts";
import { createPcgPipelines, type PcgPipelines } from "./pipelines/pcg.ts";

export const NWG = 64;

export interface GpuPcgOptions {
  maxIterations?: number;
  tolerance?: number;
  chunk?: number;
  trueResidualEvery?: number;
  /** Polled at every chunk boundary; an aborted signal returns the current x. */
  signal?: AbortSignal;
}

export interface GpuPcgResult {
  x: Float32Array;
  /**
   * Iterations executed, rounded up to the chunk boundary: the host can only
   * check convergence once per chunk, so this is an upper bound on the
   * iterations actually needed.
   */
  iterations: number;
  residual: number;
  converged: boolean;
  /** True when the run stopped at a chunk boundary because its signal aborted. */
  cancelled?: boolean;
  debugScalars?: number[];
}

export class GpuPcg {
  private readonly device: GPUDevice;
  private readonly op: GpuOperator;
  private readonly pipelines: PcgPipelines;
  private readonly n: number;

  private readonly b: GPUBuffer;
  private readonly x: GPUBuffer;
  /**
   * Best iterate seen so far, by true residual. f32 CG has an accuracy floor:
   * past it the recurrence's rounding error dominates and the iterate wanders
   * away from the solution. Keeping the best one means a longer iteration cap
   * can never make the answer worse.
   */
  private readonly bestX: GPUBuffer;
  private readonly r: GPUBuffer;
  private readonly z: GPUBuffer;
  private readonly p: GPUBuffer;
  private readonly q: GPUBuffer;
  private readonly scalars: GPUBuffer;
  private readonly partials: GPUBuffer;
  private readonly dotParams: GPUBuffer[];
  private readonly finParams: GPUBuffer[];

  private readonly dotGroups = new Map<GPUBuffer, Map<GPUBuffer, GPUBindGroup>>();
  private readonly finGroups: GPUBindGroup[] = [];
  private readonly alphaGroup: GPUBindGroup;
  private readonly betaGroup: GPUBindGroup;
  private readonly initGroup: GPUBindGroup;
  private readonly updateXGroup: GPUBindGroup;
  private readonly jacobiGroup: GPUBindGroup;
  private readonly updatePGroup: GPUBindGroup;
  private readonly trueResidualGroup: GPUBindGroup;

  constructor(device: GPUDevice, op: GpuOperator, b: Float32Array) {
    this.device = device;
    this.op = op;
    this.n = op.nDof;
    this.pipelines = createPcgPipelines(device);

    const zero = new Float32Array(this.n);
    this.b = createStorage(device, b, "pcg/b");
    this.x = createStorage(
      device,
      zero,
      "pcg/x",
      GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    );
    this.bestX = createStorage(
      device,
      zero,
      "pcg/bestX",
      GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    );
    this.r = createStorage(device, zero, "pcg/r");
    this.z = createStorage(device, zero, "pcg/z");
    this.p = createStorage(device, zero, "pcg/p");
    this.q = createStorage(device, zero, "pcg/q");
    this.scalars = createStorage(
      device,
      new Float32Array(8),
      "pcg/scalars",
      GPUBufferUsage.COPY_SRC,
    );
    this.partials = createStorage(
      device,
      // Two planes: the block sums and their compensation terms (see
      // DOT_SHADER). The compensated reduction doubles the scratch, not the work.
      new Float32Array(NWG * 2),
      "pcg/partials",
    );

    this.dotParams = [0, 1, 2, 3, 4, 5, 6, 7].map((slot) =>
      createUniform(device, Uint32Array.from([this.n, NWG, 0, 0]), `pcg/dotParams/${slot}`),
    );
    this.finParams = [0, 1, 2, 3, 4, 5, 6, 7].map((slot) =>
      createUniform(device, Uint32Array.from([NWG, slot, 0, 0]), `pcg/finParams/${slot}`),
    );
    this.finGroups = this.finParams.map((params) =>
      device.createBindGroup({
        layout: this.pipelines.finalize.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: params } },
          { binding: 1, resource: { buffer: this.partials } },
          { binding: 2, resource: { buffer: this.scalars } },
        ],
      }),
    );
    this.alphaGroup = device.createBindGroup({
      layout: this.pipelines.alpha.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.scalars } }],
    });
    this.betaGroup = device.createBindGroup({
      layout: this.pipelines.beta.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.scalars } }],
    });
    this.initGroup = device.createBindGroup({
      layout: this.pipelines.init.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.b } },
        { binding: 1, resource: { buffer: this.op.diagBuffer } },
        { binding: 2, resource: { buffer: this.x } },
        { binding: 3, resource: { buffer: this.r } },
        { binding: 4, resource: { buffer: this.z } },
        { binding: 5, resource: { buffer: this.p } },
      ],
    });
    this.updateXGroup = device.createBindGroup({
      layout: this.pipelines.updateX.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.x } },
        { binding: 1, resource: { buffer: this.r } },
        { binding: 2, resource: { buffer: this.p } },
        { binding: 3, resource: { buffer: this.q } },
        { binding: 4, resource: { buffer: this.scalars } },
      ],
    });
    this.jacobiGroup = device.createBindGroup({
      layout: this.pipelines.jacobi.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.r } },
        { binding: 1, resource: { buffer: this.op.diagBuffer } },
        { binding: 2, resource: { buffer: this.z } },
      ],
    });
    this.updatePGroup = device.createBindGroup({
      layout: this.pipelines.updateP.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.p } },
        { binding: 1, resource: { buffer: this.z } },
        { binding: 2, resource: { buffer: this.scalars } },
      ],
    });
    this.trueResidualGroup = device.createBindGroup({
      layout: this.pipelines.trueResidual.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.b } },
        { binding: 1, resource: { buffer: this.q } },
        { binding: 2, resource: { buffer: this.r } },
      ],
    });
  }

  private dispatch(
    pass: GPUComputePassEncoder,
    pipeline: GPUComputePipeline,
    group: GPUBindGroup,
  ): void {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(this.n / 64));
  }

  private dotGroup(a: GPUBuffer, b: GPUBuffer): GPUBindGroup {
    let inner = this.dotGroups.get(a);
    if (!inner) {
      inner = new Map();
      this.dotGroups.set(a, inner);
    }
    let group = inner.get(b);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.pipelines.dot.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.dotParams[0]! } },
          { binding: 1, resource: { buffer: a } },
          { binding: 2, resource: { buffer: b } },
          { binding: 3, resource: { buffer: this.partials } },
        ],
      });
      inner.set(b, group);
    }
    return group;
  }

  /** dot(a,b) -> scalars[slot], encoded into an existing encoder. */
  private encodeDot(encoder: GPUCommandEncoder, a: GPUBuffer, b: GPUBuffer, slot: number): void {
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipelines.dot);
    pass.setBindGroup(0, this.dotGroup(a, b));
    pass.dispatchWorkgroups(NWG);
    pass.end();

    const fin = encoder.beginComputePass();
    fin.setPipeline(this.pipelines.finalize);
    fin.setBindGroup(0, this.finGroups[slot]!);
    fin.dispatchWorkgroups(1);
    fin.end();
  }

  private encodeScalar(encoder: GPUCommandEncoder, pipeline: GPUComputePipeline): void {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, pipeline === this.pipelines.alpha ? this.alphaGroup : this.betaGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  private encodeIteration(
    encoder: GPUCommandEncoder,
    iteration: number,
    trueResidualEvery: number,
  ): void {
    this.op.encodeApply(encoder, this.p, this.q);
    this.encodeDot(encoder, this.p, this.q, 1);
    this.encodeScalar(encoder, this.pipelines.alpha);

    const ux = encoder.beginComputePass();
    this.dispatch(ux, this.pipelines.updateX, this.updateXGroup);
    ux.end();

    if (iteration % trueResidualEvery === 0) {
      this.op.encodeApply(encoder, this.x, this.q);
      const tr = encoder.beginComputePass();
      this.dispatch(tr, this.pipelines.trueResidual, this.trueResidualGroup);
      tr.end();
    }

    const jp = encoder.beginComputePass();
    this.dispatch(jp, this.pipelines.jacobi, this.jacobiGroup);
    jp.end();

    this.encodeDot(encoder, this.r, this.z, 4);
    this.encodeScalar(encoder, this.pipelines.beta);

    const up = encoder.beginComputePass();
    this.dispatch(up, this.pipelines.updateP, this.updatePGroup);
    up.end();
  }

  /**
   * Release the vectors and uniform buffers this solver owns. The operator is
   * caller-owned and is not touched. `solve` may be called any number of times
   * before this; afterwards the solver is unusable.
   */
  destroy(): void {
    this.dotGroups.clear();
    for (const buffer of [
      this.b,
      this.x,
      this.bestX,
      this.r,
      this.z,
      this.p,
      this.q,
      this.scalars,
      this.partials,
      ...this.dotParams,
      ...this.finParams,
    ]) {
      buffer.destroy();
    }
  }

  async solve(options: GpuPcgOptions = {}): Promise<GpuPcgResult> {
    const maxIterations = options.maxIterations ?? 2000;
    const tolerance = options.tolerance ?? 1e-6;
    const chunk = options.chunk ?? 4;
    const trueResidualEvery = options.trueResidualEvery ?? 25;

    const start = this.device.createCommandEncoder();
    const init = start.beginComputePass();
    this.dispatch(init, this.pipelines.init, this.initGroup);
    init.end();
    this.encodeDot(start, this.b, this.b, 6);
    this.encodeDot(start, this.r, this.z, 0); // initial r·z
    this.device.queue.submit([start.finish()]);

    let iterations = 0;
    let residual: number;
    let debugScalars: number[] | undefined;
    let cancelled = false;
    let bestResidual = Infinity;
    while (iterations < maxIterations) {
      // A driver reset mid-run makes every later submit a no-op; fail with the
      // real cause instead of reading back garbage residuals.
      assertDeviceAlive(this.device);
      // The host can only interrupt between chunks: one chunk is a single
      // command buffer, and WebGPU has no way to stop one mid-flight.
      if (options.signal?.aborted) {
        cancelled = true;
        break;
      }
      const encoder = this.device.createCommandEncoder();
      const stop = Math.min(maxIterations, iterations + chunk);
      for (let i = iterations + 1; i <= stop; i++) {
        this.encodeIteration(encoder, i, trueResidualEvery);
      }
      this.op.encodeApply(encoder, this.x, this.q);
      const tr = encoder.beginComputePass();
      this.dispatch(tr, this.pipelines.trueResidual, this.trueResidualGroup);
      tr.end();
      this.encodeDot(encoder, this.r, this.r, 5);
      this.device.queue.submit([encoder.finish()]);

      const scalars = await readF32(this.device, this.scalars, 8);
      if (!debugScalars) debugScalars = Array.from(scalars);
      iterations = stop;
      residual = Math.sqrt(Math.max(0, scalars[5]!) / scalars[6]!);
      if (residual < bestResidual) {
        // Record the best iterate before the next chunk overwrites x. The copy
        // is one small device-side memcpy, submitted with the next encoder
        // rather than its own.
        bestResidual = residual;
        const keep = this.device.createCommandEncoder();
        keep.copyBufferToBuffer(this.x, 0, this.bestX, 0, this.n * 4);
        this.device.queue.submit([keep.finish()]);
      }
      if (residual < tolerance) break;
    }

    // Return the best iterate, not necessarily the last one. If no chunk beat
    // the starting point (a solve that made things worse on every chunk), fall
    // back to x itself.
    if (bestResidual === Infinity) {
      const keep = this.device.createCommandEncoder();
      keep.copyBufferToBuffer(this.x, 0, this.bestX, 0, this.n * 4);
      this.device.queue.submit([keep.finish()]);
    }

    // `encodeIteration` replaces the recursive residual r with the true
    // residual b - Kx every `trueResidualEvery` iterations. The loop above then
    // evaluates one more iteration with that replaced r, so the vector and the
    // scalar the loop tested belong to different recurrences. Recompute the
    // true residual at the returned x, so `residual` describes exactly the `x`
    // this method returns. Cost: one operator apply and one dot.
    const check = this.device.createCommandEncoder();
    this.op.encodeApply(check, this.bestX, this.q);
    const last = check.beginComputePass();
    this.dispatch(last, this.pipelines.trueResidual, this.trueResidualGroup);
    last.end();
    this.encodeDot(check, this.r, this.r, 5);
    this.device.queue.submit([check.finish()]);
    const finalScalars = await readF32(this.device, this.scalars, 8);
    assertDeviceAlive(this.device);
    residual = Math.sqrt(Math.max(0, finalScalars[5]!) / finalScalars[6]!);
    if (!debugScalars) debugScalars = Array.from(finalScalars);

    const x = await readF32(this.device, this.bestX, this.n);
    return {
      x,
      iterations,
      residual,
      converged: !cancelled && residual < tolerance,
      cancelled,
      debugScalars,
    };
  }
}
