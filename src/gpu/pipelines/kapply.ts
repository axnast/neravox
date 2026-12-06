/** Matrix-free hex8 K·u on the GPU: gather form in two dispatches. */

/** Gather form: one dispatch writes partials, one reduces them into y. */
const COMPUTE_SHADER = /* wgsl */ `
struct Params { count: u32, pad0: u32, pad1: u32, pad2: u32 };

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> edof: array<u32>;
@group(0) @binding(2) var<storage, read> factors: array<f32>;
@group(0) @binding(3) var<storage, read> u: array<f32>;
@group(0) @binding(4) var<storage, read_write> partial: array<f32>;
@group(0) @binding(5) var<storage, read> ke: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let e = gid.x;
  if (e >= params.count) { return; }
  let f = factors[e];
  var ue: array<f32, 24>;
  for (var a = 0u; a < 24u; a = a + 1u) { ue[a] = u[edof[e * 24u + a]]; }
  for (var a = 0u; a < 24u; a = a + 1u) {
    var s = 0.0;
    for (var b = 0u; b < 24u; b = b + 1u) { s = s + ke[a * 24u + b] * ue[b]; }
    partial[e * 24u + a] = f * s;
  }
}
`;

const REDUCE_SHADER = /* wgsl */ `
struct Params { nNode: u32, pad0: u32, pad1: u32, pad2: u32 };

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> incident: array<u32>;
@group(0) @binding(2) var<storage, read> partial: array<f32>;
@group(0) @binding(3) var<storage, read> u: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<storage, read> fixedMask: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let d = gid.x;
  if (d >= params.nNode * 3u || d >= arrayLength(&y)) { return; }
  if (fixedMask[d] != 0u) { y[d] = u[d]; return; }
  let n = d / 3u;
  let component = d % 3u;
  let base = n * 16u;
  var sum = 0.0;
  for (var slot = 0u; slot < 8u; slot = slot + 1u) {
    let value = incident[base + slot * 2u];
    if (value == 0xffffffffu) { continue; }
    let a = incident[base + slot * 2u + 1u];
    sum = sum + partial[value * 24u + a * 3u + component];
  }
  y[d] = sum;
}
`;

export interface ApplyPipelines {
  compute: GPUComputePipeline;
  reduce: GPUComputePipeline;
}

export function createApplyPipelines(device: GPUDevice): ApplyPipelines {
  const module = (code: string, label: string) => device.createShaderModule({ code, label });
  return {
    compute: device.createComputePipeline({
      label: "kapply/compute",
      layout: "auto",
      compute: { module: module(COMPUTE_SHADER, "kapply/compute.wgsl"), entryPoint: "main" },
    }),
    reduce: device.createComputePipeline({
      label: "kapply/reduce",
      layout: "auto",
      compute: { module: module(REDUCE_SHADER, "kapply/reduce.wgsl"), entryPoint: "main" },
    }),
  };
}
