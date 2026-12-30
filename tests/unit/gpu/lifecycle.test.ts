import { beforeAll, describe, expect, it } from "vitest";
import { buildMesh } from "../../../src/core/mesh.ts";
import { hex8Ke } from "../../../src/core/hex8.ts";
import { GpuOperator } from "../../../src/gpu/operator.ts";
import { GpuPcg } from "../../../src/gpu/cg.ts";
import { releaseReadbackPool, readbackPoolSize } from "../../../src/gpu/buffers.ts";
import {
  DeviceLostError,
  assertDeviceAlive,
  deviceLostInfo,
  watchDeviceLoss,
} from "../../../src/gpu/device.ts";

/** The usage-flag table `createStorage` reads; Node has no WebGPU globals. */
beforeAll(() => {
  (globalThis as Record<string, unknown>).GPUBufferUsage = {
    STORAGE: 1 << 7,
    COPY_DST: 1 << 3,
    COPY_SRC: 1 << 2,
    UNIFORM: 1 << 6,
    MAP_READ: 1,
  };
  (globalThis as Record<string, unknown>).GPUMapMode = { READ: 1 };
});

interface FakeBuffer {
  label: string;
  size: number;
  destroyed: boolean;
  mapAsync(): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

/**
 * The minimum of the GPUDevice surface the operator and the PCG solver touch,
 * plus a ledger of every buffer created and destroyed.
 */
function fakeDevice() {
  const created: FakeBuffer[] = [];
  const bindGroups: Array<{ entries: Array<{ binding: number; resource: { buffer: unknown } }> }> =
    [];
  const device = {
    queue: { writeBuffer() {}, submit() {} },
    createBuffer(descriptor: { label?: string; size?: number }) {
      const buffer: FakeBuffer = {
        label: descriptor.label ?? "",
        size: descriptor.size ?? 0,
        destroyed: false,
        async mapAsync() {},
        getMappedRange() {
          return new ArrayBuffer(Math.max(4, buffer.size));
        },
        unmap() {},
        destroy() {
          buffer.destroyed = true;
        },
      };
      created.push(buffer);
      return buffer;
    },
    createShaderModule() {
      return {};
    },
    createComputePipeline() {
      return { getBindGroupLayout: () => ({}) };
    },
    createBindGroup(descriptor: {
      entries: Array<{ binding: number; resource: { buffer: unknown } }>;
    }) {
      bindGroups.push(descriptor);
      return {};
    },
    createCommandEncoder() {
      return {
        beginComputePass() {
          return {
            setPipeline() {},
            setBindGroup() {},
            dispatchWorkgroups() {},
            end() {},
          };
        },
        copyBufferToBuffer() {},
        finish() {
          return {};
        },
      };
    },
  } as unknown as GPUDevice;
  return { created, bindGroups, device };
}

function smallSetup() {
  const mesh = buildMesh({ nx: 2, ny: 2, nz: 2 });
  const fixed = new Uint8Array(mesh.nDof);
  for (let i = 0; i < mesh.nDof; i++) fixed[i] = i < 3 ? 1 : 0;
  return { mesh, fixed, ke: hex8Ke(1, 0.3) };
}

describe("GPU resource lifecycle", () => {
  it("destroys every buffer the operator and solver allocate", () => {
    const { device, created } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();

    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const pcg = new GpuPcg(device, operator, new Float32Array(mesh.nDof));

    expect(created.length).toBeGreaterThan(0);
    expect(created.every((b) => !b.destroyed)).toBe(true);

    pcg.destroy();
    operator.destroy();

    expect(created.every((b) => b.destroyed)).toBe(true);
  });

  it("a solver reused across solves allocates nothing new", async () => {
    const { device, created } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();

    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const pcg = new GpuPcg(device, operator, new Float32Array(mesh.nDof));
    const afterConstruction = created.length;

    await pcg.solve({ maxIterations: 1, chunk: 1 });
    const afterFirst = created.length;
    await pcg.solve({ maxIterations: 1, chunk: 1 });
    const afterSecond = created.length;

    // The first solve creates at most the two pooled readback buffers (one per
    // size: the 8-float scalars and the n-float solution). Nothing after that.
    expect(afterSecond).toBe(afterFirst);
    expect(afterFirst - afterConstruction).toBeLessThanOrEqual(2);
  });

  it("releases the readback pool and reports it empty afterwards", async () => {
    const { device } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();

    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const pcg = new GpuPcg(device, operator, new Float32Array(mesh.nDof));
    await pcg.solve({ maxIterations: 1, chunk: 1 });
    expect(readbackPoolSize(device)).toBeGreaterThan(0);

    const released = releaseReadbackPool(device);
    expect(released).toBeGreaterThan(0);
    expect(readbackPoolSize(device)).toBe(0);
    // A second release is a no-op, not an error.
    expect(releaseReadbackPool(device)).toBe(0);

    pcg.destroy();
    operator.destroy();
  });

  it("destroy is idempotent on both the operator and the solver", () => {
    const { device, created } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();
    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const pcg = new GpuPcg(device, operator, new Float32Array(mesh.nDof));
    pcg.destroy();
    pcg.destroy();
    operator.destroy();
    operator.destroy();
    expect(created.every((b) => b.destroyed)).toBe(true);
  });

  it("caches bind groups by buffer pair and reuses them across applies", () => {
    const { device, bindGroups } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();
    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const afterConstruction = bindGroups.length;

    const encoder = device.createCommandEncoder();
    // Same (u, y) twice: no new bind group the second time.
    operator.encodeApply(encoder, operator.uBuffer, operator.yBuffer);
    const afterFirst = bindGroups.length;
    operator.encodeApply(encoder, operator.uBuffer, operator.yBuffer);
    expect(bindGroups.length).toBe(afterFirst);

    // A new source buffer gets its own compute group, not the cached one.
    operator.encodeApply(encoder, operator.yBuffer, operator.uBuffer);
    expect(bindGroups.length).toBeGreaterThan(afterFirst);
    expect(bindGroups.length).toBeGreaterThan(afterConstruction);
    operator.destroy();
  });

  it("setDensity and setDiagonal reuse their staging arrays across updates", () => {
    // Item 11: the design loop calls both once per iteration. Each call used to
    // allocate a fresh Float32Array (nElem and nDof floats); with a 1M-element
    // grid that is 12 MB of garbage per iteration. The staging buffers are
    // allocated once and written over.
    const { device } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();
    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);

    const writes: Array<{ buffer: GPUBuffer; offset: number; data: GPUAllowSharedBufferSource }> =
      [];
    (device.queue as unknown as { writeBuffer: (...args: unknown[]) => void }).writeBuffer = (
      buffer,
      offset,
      data,
    ) => {
      writes.push({
        buffer: buffer as GPUBuffer,
        offset: offset as number,
        data: data as GPUAllowSharedBufferSource,
      });
    };

    const rho = new Float64Array(mesh.nElem).fill(0.4);
    const diag = new Float64Array(mesh.nDof).fill(2);
    operator.setDensity(rho);
    operator.setDiagonal(diag);
    const first = writes.map((w) => w.data);
    operator.setDensity(rho);
    operator.setDiagonal(diag);
    const second = writes.map((w) => w.data);

    // Same two ArrayBuffer objects, not four fresh ones.
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    // And the values actually reached the buffers. The factor is the SIMP
    // interpolation `Emin + rho^3 (1 - Emin)`, not rho^3.
    expect(Array.from(first[0] as Float32Array)[0]).toBeCloseTo(1e-6 + 0.4 ** 3 * (1 - 1e-6), 6);
    expect(Array.from(first[1] as Float32Array)[0]).toBe(2);

    operator.destroy();
  });

  it("surfaces DeviceLostError once the device reports loss", async () => {
    const { device } = fakeDevice();
    const { mesh, fixed, ke } = smallSetup();
    let resolveLost!: (info: { reason: string }) => void;
    (device as unknown as { lost: Promise<{ reason: string }> }).lost = new Promise((resolve) => {
      resolveLost = resolve;
    });
    watchDeviceLoss(device);
    expect(deviceLostInfo(device)).toBeUndefined();
    resolveLost({ reason: "destroyed" });
    await Promise.resolve();
    await Promise.resolve();
    expect(deviceLostInfo(device)?.reason).toBe("destroyed");
    expect(() => assertDeviceAlive(device)).toThrow(DeviceLostError);

    const operator = new GpuOperator(device, mesh, ke, fixed, 1e-6, 3);
    const pcg = new GpuPcg(device, operator, new Float32Array(mesh.nDof));
    await expect(pcg.solve({ maxIterations: 1, chunk: 1 })).rejects.toThrow(/GPU device lost/);
    pcg.destroy();
    operator.destroy();
  });
});
