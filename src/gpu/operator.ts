/** WebGPU matrix-free operator. Layout and masking match the CPU operator. */

import type { Mesh3D } from "../core/mesh.ts";
import { createStorage, createUniform, readF32 } from "./buffers.ts";
import { createApplyPipelines, type ApplyPipelines } from "./pipelines/kapply.ts";

export class GpuOperator {
  readonly nDof: number;
  readonly nElem: number;
  readonly uBuffer: GPUBuffer;
  readonly yBuffer: GPUBuffer;
  readonly factorsBuffer: GPUBuffer;
  readonly diagBuffer: GPUBuffer;
  readonly fixedBuffer: GPUBuffer;
  readonly fixedCount: number;
  readonly partialBuffer: GPUBuffer;
  readonly incidentBuffer: GPUBuffer;

  private readonly device: GPUDevice;
  private readonly fixedMaskBuffer: GPUBuffer;
  private readonly computeParamBuffer: GPUBuffer;
  private readonly reduceParamBuffer: GPUBuffer;
  private readonly pipelines: ApplyPipelines;
  private readonly edofBuffer: GPUBuffer;
  private readonly computeGroups = new Map<GPUBuffer, GPUBindGroup>();
  private readonly reduceGroups = new Map<GPUBuffer, Map<GPUBuffer, GPUBindGroup>>();
  // Staging arrays reused by every setDensity/setDiagonal call. The design loop
  // updates these once per iteration; allocating two typed arrays of nElem and
  // nDof floats each time was pure churn for a writeBuffer call that copies
  // them immediately.
  private readonly factorsStaging: Float32Array;
  private readonly diagStaging: Float32Array;

  constructor(
    device: GPUDevice,
    mesh: Mesh3D,
    ke: Float64Array,
    fixed: Uint8Array,
    private readonly Emin = 1e-6,
    penal = 3,
  ) {
    // setDensity is written for p=3; reject any other penalty.
    if (penal !== 3) throw new Error(`GpuOperator implements SIMP p=3; got penal=${penal}`);
    this.device = device;
    this.nDof = mesh.nDof;
    this.nElem = mesh.nElem;
    // The element matrix is a WGSL `const`, not a storage binding: it is the
    // same 576 numbers for every element, so compiling it in removes a binding
    // and lets the inner loop constant-fold.
    this.pipelines = createApplyPipelines(device, Float32Array.from(ke));
    this.factorsStaging = new Float32Array(mesh.nElem);
    this.diagStaging = new Float32Array(mesh.nDof);
    this.edofBuffer = createStorage(device, Uint32Array.from(mesh.edof), "edof");
    this.factorsBuffer = createStorage(device, new Float32Array(mesh.nElem).fill(1), "factors");
    this.uBuffer = createStorage(device, new Float32Array(mesh.nDof), "u", GPUBufferUsage.COPY_SRC);
    this.yBuffer = createStorage(device, new Float32Array(mesh.nDof), "y", GPUBufferUsage.COPY_SRC);
    this.diagBuffer = createStorage(device, new Float32Array(mesh.nDof), "diag");
    const fixedIndices: number[] = [];
    for (let i = 0; i < fixed.length; i++) if (fixed[i]) fixedIndices.push(i);
    const fixedList = Uint32Array.from(fixedIndices);
    this.fixedCount = fixedList.length;
    this.fixedBuffer = createStorage(device, fixedList, "fixed");

    const fixedMask = new Uint32Array(mesh.nDof);
    for (let i = 0; i < fixed.length; i++) fixedMask[i] = fixed[i]! ? 1 : 0;
    this.fixedMaskBuffer = createStorage(device, fixedMask, "fixedMask");

    // Node -> incident (element, local node) table. Eight slots suffice: each
    // node touches at most eight hex8 elements.
    const incident = new Uint32Array(mesh.nNode * 16).fill(0xffffffff);
    const counts = new Uint8Array(mesh.nNode);
    for (let e = 0; e < mesh.nElem; e++) {
      for (let a = 0; a < 8; a++) {
        const node = Math.floor(mesh.edof[e * 24 + a * 3]! / 3);
        const slot = counts[node]!;
        if (slot >= 8) throw new Error(`node ${node} has more than 8 incident elements`);
        incident[node * 16 + slot * 2] = e;
        incident[node * 16 + slot * 2 + 1] = a;
        counts[node] = slot + 1;
      }
    }
    this.incidentBuffer = createStorage(device, incident, "incident");
    this.partialBuffer = createStorage(
      device,
      new Float32Array(mesh.nElem * 24),
      "partial",
      GPUBufferUsage.COPY_SRC,
    );
    this.computeParamBuffer = createUniform(
      device,
      Uint32Array.from([mesh.nElem, 0, 0, 0]),
      "computeParams",
    );
    this.reduceParamBuffer = createUniform(
      device,
      Uint32Array.from([mesh.nNode, 0, 0, 0]),
      "reduceParams",
    );
  }

  setDensity(rho: Float32Array | Float64Array): void {
    const factors = this.factorsStaging;
    for (let e = 0; e < this.nElem; e++) {
      const r = rho[e]!;
      factors[e] = this.Emin + r * r * r * (1 - this.Emin);
    }
    this.device.queue.writeBuffer(
      this.factorsBuffer,
      0,
      factors as unknown as GPUAllowSharedBufferSource,
    );
  }

  setDiagonal(diag: Float32Array | Float64Array): void {
    // Accept Float64Array directly: the CPU diagonal is f64, and copying it
    // into a fresh Float32Array only to hand it to writeBuffer allocated on
    // every design iteration.
    const staging = this.diagStaging;
    staging.set(diag);
    this.device.queue.writeBuffer(
      this.diagBuffer,
      0,
      staging as unknown as GPUAllowSharedBufferSource,
    );
  }

  /** Encode `y = K u` into an existing encoder, without any host round-trip. */
  encodeApply(encoder: GPUCommandEncoder, u: GPUBuffer, y: GPUBuffer): void {
    let computeGroup = this.computeGroups.get(u);
    if (!computeGroup) {
      computeGroup = this.device.createBindGroup({
        layout: this.pipelines.compute.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.computeParamBuffer } },
          { binding: 1, resource: { buffer: this.edofBuffer } },
          { binding: 2, resource: { buffer: this.factorsBuffer } },
          { binding: 3, resource: { buffer: u } },
          { binding: 4, resource: { buffer: this.partialBuffer } },
        ],
      });
      this.computeGroups.set(u, computeGroup);
    }
    let inner = this.reduceGroups.get(u);
    if (!inner) {
      inner = new Map();
      this.reduceGroups.set(u, inner);
    }
    let reduceGroup = inner.get(y);
    if (!reduceGroup) {
      reduceGroup = this.device.createBindGroup({
        layout: this.pipelines.reduce.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.reduceParamBuffer } },
          { binding: 1, resource: { buffer: this.incidentBuffer } },
          { binding: 2, resource: { buffer: this.partialBuffer } },
          { binding: 3, resource: { buffer: u } },
          { binding: 4, resource: { buffer: y } },
          { binding: 5, resource: { buffer: this.fixedMaskBuffer } },
        ],
      });
      inner.set(y, reduceGroup);
    }

    const computePass = encoder.beginComputePass();
    computePass.setPipeline(this.pipelines.compute);
    computePass.setBindGroup(0, computeGroup);
    computePass.dispatchWorkgroups(Math.ceil(this.nElem / 64));
    computePass.end();

    const reducePass = encoder.beginComputePass();
    reducePass.setPipeline(this.pipelines.reduce);
    reducePass.setBindGroup(0, reduceGroup);
    reducePass.dispatchWorkgroups(Math.ceil(this.nDof / 64));
    reducePass.end();
  }

  /**
   * Release every GPU resource this operator owns. Bind groups are dropped by
   * clearing the caches; the buffers behind them are destroyed explicitly. The
   * operator is unusable afterwards - create a new one for the next run.
   */
  destroy(): void {
    this.computeGroups.clear();
    this.reduceGroups.clear();
    for (const buffer of [
      this.edofBuffer,
      this.factorsBuffer,
      this.uBuffer,
      this.yBuffer,
      this.diagBuffer,
      this.fixedBuffer,
      this.fixedMaskBuffer,
      this.incidentBuffer,
      this.partialBuffer,
      this.computeParamBuffer,
      this.reduceParamBuffer,
    ]) {
      buffer.destroy();
    }
  }

  /** Host-facing helper: upload u, dispatch, read back the result. */
  async apply(u: Float32Array): Promise<Float32Array> {
    this.device.queue.writeBuffer(this.uBuffer, 0, u as unknown as GPUAllowSharedBufferSource);
    const encoder = this.device.createCommandEncoder();
    this.encodeApply(encoder, this.uBuffer, this.yBuffer);
    this.device.queue.submit([encoder.finish()]);
    return readF32(this.device, this.yBuffer, this.nDof);
  }
}
