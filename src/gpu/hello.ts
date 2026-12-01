/** WebGPU "hello compute": doubles a buffer on the GPU and checks the result. */

const SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> data: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < arrayLength(&data)) {
    data[i] = data[i] * 2.0;
  }
}
`;

export interface HelloResult {
  ok: boolean;
  n: number;
  ms: number;
  message: string;
}

/**
 * Round-trips `n` f32 values through a compute dispatch. Values are integers
 * below 2^17, so doubling is exact in f32 and the comparison can be strict.
 */
export async function runHelloCompute(device: GPUDevice, n = 1 << 16): Promise<HelloResult> {
  const started = performance.now();
  const input = new Float32Array(n);
  for (let i = 0; i < n; i++) input[i] = i;

  const storage = device.createBuffer({
    label: "hello/storage",
    size: input.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const readback = device.createBuffer({
    label: "hello/readback",
    size: input.byteLength,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(storage, 0, input);

  const pipeline = device.createComputePipeline({
    label: "hello/double",
    layout: "auto",
    compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: "main" },
  });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: storage } }],
  });

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(Math.ceil(n / 64));
  pass.end();
  encoder.copyBufferToBuffer(storage, 0, readback, 0, input.byteLength);
  device.queue.submit([encoder.finish()]);

  await readback.mapAsync(GPUMapMode.READ);
  const output = new Float32Array(readback.getMappedRange().slice(0));
  readback.unmap();

  storage.destroy();
  readback.destroy();

  let mismatch = -1;
  for (let i = 0; i < n; i++) {
    if (output[i] !== input[i]! * 2) {
      mismatch = i;
      break;
    }
  }

  const ms = Math.round((performance.now() - started) * 100) / 100;
  return {
    ok: mismatch === -1,
    n,
    ms,
    message:
      mismatch === -1
        ? `GPU compute round-trip OK — ${n.toLocaleString("en-US")} f32 in ${ms} ms.`
        : `GPU result mismatch at index ${mismatch}: expected ${input[mismatch]! * 2}, got ${output[mismatch]}.`,
  };
}
