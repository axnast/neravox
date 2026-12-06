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

const readbackPool = new WeakMap<
  GPUDevice,
  Map<number, { buffer: GPUBuffer; queue: Promise<void> }>
>();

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
  let entry = bySize.get(bytes);
  if (!entry) {
    entry = { buffer: createReadback(device, bytes, "readback"), queue: Promise.resolve() };
    bySize.set(bytes, entry);
  }
  // One readback buffer per size is pooled; concurrent reads of the same size
  // wait for each other instead of mapping the buffer twice.
  const previous = entry.queue;
  let release!: () => void;
  entry.queue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const readback = entry.buffer;
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, readback, 0, count * 4);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const result = new Float32Array(readback.getMappedRange().slice(0));
    readback.unmap();
    return result;
  } finally {
    release();
  }
}
