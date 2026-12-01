/** WebGPU "hello compute": doubles an array on the GPU and checks the result. */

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
  adapter: string;
  maxStorageBufferBindingSize: number;
  maxBufferSize: number;
  message: string;
}

export async function runHelloCompute(n = 1024): Promise<HelloResult> {
  if (!navigator.gpu) {
    return { ok: false, adapter: "none", maxStorageBufferBindingSize: 0, maxBufferSize: 0, message: "WebGPU not available in this browser." };
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    return { ok: false, adapter: "none", maxStorageBufferBindingSize: 0, maxBufferSize: 0, message: "No GPU adapter found." };
  }
  const device = await adapter.requestDevice({
  requiredLimits: {
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    maxBufferSize: adapter.limits.maxBufferSize,
  },
});
  const input = new Float32Array(n).map((_, i) => i);

  const storage = device.createBuffer({
    size: input.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const readback = device.createBuffer({
    size: input.byteLength,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(storage, 0, input);

  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: "main" },
  });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: storage } }],
  });

  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(Math.ceil(n / 64));
  pass.end();
  enc.copyBufferToBuffer(storage, 0, readback, 0, input.byteLength);
  device.queue.submit([enc.finish()]);

  await readback.mapAsync(GPUMapMode.READ);
  const out = new Float32Array(readback.getMappedRange().slice(0));
  readback.unmap();

  const ok = out.every((v, i) => v === input[i]! * 2);
  const info = adapter.info;
  return {
    ok,
    adapter: [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(" ") || "unknown",
    maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
    maxBufferSize: device.limits.maxBufferSize,
    message: ok ? "GPU compute round-trip OK." : "GPU result mismatch.",
  };
}
