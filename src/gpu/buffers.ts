/** Small typed-array helpers for WebGPU storage buffers. */

export type NumericArray = Float32Array | Uint32Array | Int32Array;

export function createStorage(
  device: GPUDevice,
  data: NumericArray,
  label: string,
  extra: GPUBufferUsageFlags = 0,
): GPUBuffer {
  const size = Math.max(4, data.byteLength);
  const buffer = device.createBuffer({
    label,
    size,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra,
  });
  device.queue.writeBuffer(
    buffer,
    0,
    data.buffer as ArrayBuffer as GPUAllowSharedBufferSource,
    data.byteOffset,
    data.byteLength,
  );
  return buffer;
}

export function createUniform(device: GPUDevice, data: Uint32Array, label: string): GPUBuffer {
  const buffer = device.createBuffer({
    label,
    size: Math.max(16, data.byteLength),
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(
    buffer,
    0,
    data.buffer as ArrayBuffer as GPUAllowSharedBufferSource,
    data.byteOffset,
    data.byteLength,
  );
  return buffer;
}

export function createReadback(device: GPUDevice, size: number, label: string): GPUBuffer {
  return device.createBuffer({
    label,
    size: Math.max(4, size),
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
}

const readbackPool = new WeakMap<GPUDevice, Map<number, GPUBuffer>>();

export async function readF32(
  device: GPUDevice,
  buffer: GPUBuffer,
  count: number,
): Promise<Float32Array> {
  const bytes = Math.max(4, count * 4);
  let bySize = readbackPool.get(device);
  if (!bySize) {
    bySize = new Map();
    readbackPool.set(device, bySize);
  }
  let readback = bySize.get(bytes);
  if (!readback) {
    readback = createReadback(device, bytes, "readback");
    bySize.set(bytes, readback);
  }
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, readback, 0, count * 4);
  device.queue.submit([encoder.finish()]);
  await readback.mapAsync(GPUMapMode.READ);
  const result = new Float32Array(readback.getMappedRange().slice(0));
  readback.unmap();
  return result;
}
