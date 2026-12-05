/** WebGPU matrix-free operator. Layout and masking match the CPU operator. */

import { elementIndex, type Grid } from "../core/grid.ts";
import type { Mesh3D } from "../core/mesh.ts";
import { createStorage, createUniform, readF32 } from "./buffers.ts";
import { createApplyPipelines, type ApplyPipelines } from "./pipelines/kapply.ts";

/** Elements grouped by (i&1, j&1, k&1): no two in a group share a node. */
export function parityColors(g: Grid): Uint32Array[] {
  const lists: number[][] = Array.from({ length: 8 }, () => []);
  for (let k = 0; k < g.nz; k++) {
    for (let j = 0; j < g.ny; j++) {
      for (let i = 0; i < g.nx; i++) {
        const color = (i & 1) | ((j & 1) << 1) | ((k & 1) << 2);
        lists[color]!.push(elementIndex(g, i, j, k));
      }
    }
  }
  return lists.map((list) => Uint32Array.from(list));
}

export class GpuOperator {
  readonly nDof: number;
  readonly nElem: number;
  readonly uBuffer: GPUBuffer;
  readonly yBuffer: GPUBuffer;
  readonly factorsBuffer: GPUBuffer;
  readonly keBuffer: GPUBuffer;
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
  private readonly colors: Uint32Array[];
  private readonly colorBuffers: GPUBuffer[];
  private readonly paramBuffers: GPUBuffer[];
  private readonly edofBuffer: GPUBuffer;
  private applyGroups = new Map<GPUBuffer, Map<GPUBuffer, GPUBindGroup[]>>();
  private zeroGroups = new Map<GPUBuffer, GPUBindGroup>();
  private maskGroups = new Map<GPUBuffer, Map<GPUBuffer, GPUBindGroup>>();
  private computeGroups = new Map<GPUBuffer, GPUBindGroup>();
  private reduceGroups = new Map<GPUBuffer, Map<GPUBuffer, GPUBindGroup>>();

  constructor(
    device: GPUDevice,
    mesh: Mesh3D,
    ke: Float64Array,
    fixed: Uint8Array,
    private readonly Emin = 1e-6,
    private readonly penal = 3,
  ) {
    this.device = device;
    this.nDof = mesh.nDof;
    this.nElem = mesh.nElem;
    this.pipelines = createApplyPipelines(device);
    this.colors = parityColors(mesh);
    this.colorBuffers = this.colors.map((list, i) => createStorage(device, list, `color/${i}`));
    this.paramBuffers = this.colors.map((list, i) =>
      createUniform(device, Uint32Array.from([list.length, 0, 0, 0]), `params/${i}`),
    );
    this.edofBuffer = createStorage(device, Uint32Array.from(mesh.edof), "edof");
    this.keBuffer = createStorage(device, Float32Array.from(ke), "ke");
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
    const factors = new Float32Array(this.nElem);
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

  setDiagonal(diag: Float32Array): void {
    this.device.queue.writeBuffer(
      this.diagBuffer,
      0,
      diag as unknown as GPUAllowSharedBufferSource,
    );
  }

  private applyGroupsFor(u: GPUBuffer, y: GPUBuffer): GPUBindGroup[] {
    let inner = this.applyGroups.get(u);
    if (!inner) {
      inner = new Map();
      this.applyGroups.set(u, inner);
    }
    let groups = inner.get(y);
    if (!groups) {
      groups = this.colors.map((_, i) =>
        this.device.createBindGroup({
          layout: this.pipelines.apply.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.paramBuffers[i]! } },
            { binding: 1, resource: { buffer: this.colorBuffers[i]! } },
            { binding: 2, resource: { buffer: this.edofBuffer } },
            { binding: 3, resource: { buffer: this.factorsBuffer } },
            { binding: 4, resource: { buffer: u } },
            { binding: 5, resource: { buffer: y } },
            { binding: 6, resource: { buffer: this.keBuffer } },
          ],
        }),
      );
      inner.set(y, groups);
    }
    return groups;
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
          { binding: 5, resource: { buffer: this.keBuffer } },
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

  /** Host-facing helper: upload u, dispatch, read back the result. */
  async apply(u: Float32Array): Promise<Float32Array> {
    this.device.queue.writeBuffer(this.uBuffer, 0, u as unknown as GPUAllowSharedBufferSource);
    const encoder = this.device.createCommandEncoder();
    this.encodeApply(encoder, this.uBuffer, this.yBuffer);
    this.device.queue.submit([encoder.finish()]);
    return readF32(this.device, this.yBuffer, this.nDof);
  }
}
