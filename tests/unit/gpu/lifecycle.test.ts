import { beforeAll, describe, expect, it } from "vitest";
import { buildMesh } from "../../../src/core/mesh.ts";
import { hex8Ke } from "../../../src/core/hex8.ts";
import { GpuOperator } from "../../../src/gpu/operator.ts";
import { GpuPcg } from "../../../src/gpu/cg.ts";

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
    createBindGroup() {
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
  return { created, device };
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
});
