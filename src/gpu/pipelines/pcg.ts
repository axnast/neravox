/** Device-side conjugate-gradient kernels. No host sync between iterations. */

const DOT_SHADER = /* wgsl */ `
struct DotParams { n: u32, nwg: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<uniform> params: DotParams;
@group(0) @binding(1) var<storage, read> a: array<f32>;
@group(0) @binding(2) var<storage, read> b: array<f32>;
@group(0) @binding(3) var<storage, read_write> partials: array<f32>;
var<workgroup> tmp: array<f32, 64>;

@compute @workgroup_size(64)
fn main(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wg: vec3<u32>,
) {
  let stride = 64u * params.nwg;
  var s = 0.0;
  var i = wg.x * 64u + lid.x;
  loop {
    if (i >= params.n) { break; }
    s = s + a[i] * b[i];
    i = i + stride;
  }
  tmp[lid.x] = s;
  workgroupBarrier();
  for (var off = 32u; off > 0u; off = off / 2u) {
    if (lid.x < off) { tmp[lid.x] = tmp[lid.x] + tmp[lid.x + off]; }
    workgroupBarrier();
  }
  if (lid.x == 0u) { partials[wg.x] = tmp[0]; }
}
`;

const FINALIZE_SHADER = /* wgsl */ `
struct FinParams { nwg: u32, slot: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<uniform> params: FinParams;
@group(0) @binding(1) var<storage, read> partials: array<f32>;
@group(0) @binding(2) var<storage, read_write> scalars: array<f32>;
var<workgroup> tmp: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  tmp[lid.x] = select(0.0, partials[lid.x], lid.x < params.nwg);
  workgroupBarrier();
  for (var off = 32u; off > 0u; off = off / 2u) {
    if (lid.x < off) { tmp[lid.x] = tmp[lid.x] + tmp[lid.x + off]; }
    workgroupBarrier();
  }
  if (lid.x == 0u) { scalars[params.slot] = tmp[0]; }
}
`;

const ALPHA_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> scalars: array<f32>;
@compute @workgroup_size(1) fn main() {
  // Once CG has converged, p·Kp underflows in f32. Without this guard alpha
  // explodes and the solution diverges before the host notices convergence.
  if (scalars[1] > 1e-20) { scalars[2] = scalars[0] / scalars[1]; }
  else { scalars[2] = 0.0; }
}
`;

const BETA_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> scalars: array<f32>;
@compute @workgroup_size(1) fn main() {
  if (scalars[0] > 1e-20) { scalars[3] = scalars[4] / scalars[0]; }
  else { scalars[3] = 0.0; }
}
`;

const INIT_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read> b: array<f32>;
@group(0) @binding(1) var<storage, read> diag: array<f32>;
@group(0) @binding(2) var<storage, read_write> x: array<f32>;
@group(0) @binding(3) var<storage, read_write> r: array<f32>;
@group(0) @binding(4) var<storage, read_write> z: array<f32>;
@group(0) @binding(5) var<storage, read_write> p: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&x)) { return; }
  x[gid.x] = 0.0;
  r[gid.x] = b[gid.x];
  z[gid.x] = b[gid.x] / diag[gid.x];
  p[gid.x] = z[gid.x];
}
`;

const UPDATE_X_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> r: array<f32>;
@group(0) @binding(2) var<storage, read> p: array<f32>;
@group(0) @binding(3) var<storage, read> q: array<f32>;
@group(0) @binding(4) var<storage, read> scalars: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&x)) { return; }
  let alpha = scalars[2];
  x[gid.x] = x[gid.x] + alpha * p[gid.x];
  r[gid.x] = r[gid.x] - alpha * q[gid.x];
}
`;

const JACOBI_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read> r: array<f32>;
@group(0) @binding(1) var<storage, read> diag: array<f32>;
@group(0) @binding(2) var<storage, read_write> z: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&z)) { return; }
  z[gid.x] = r[gid.x] / diag[gid.x];
}
`;

const UPDATE_P_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> p: array<f32>;
@group(0) @binding(1) var<storage, read> z: array<f32>;
@group(0) @binding(2) var<storage, read_write> scalars: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x < arrayLength(&p)) { p[gid.x] = z[gid.x] + scalars[3] * p[gid.x]; }
  if (gid.x == 0u) { scalars[0] = scalars[4]; }
}
`;

const TRUE_RESIDUAL_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read> b: array<f32>;
@group(0) @binding(1) var<storage, read> q: array<f32>;
@group(0) @binding(2) var<storage, read_write> r: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&r)) { return; }
  r[gid.x] = b[gid.x] - q[gid.x];
}
`;

export interface PcgPipelines {
  dot: GPUComputePipeline;
  finalize: GPUComputePipeline;
  alpha: GPUComputePipeline;
  beta: GPUComputePipeline;
  init: GPUComputePipeline;
  updateX: GPUComputePipeline;
  jacobi: GPUComputePipeline;
  updateP: GPUComputePipeline;
  trueResidual: GPUComputePipeline;
}

export function createPcgPipelines(device: GPUDevice): PcgPipelines {
  const make = (label: string, code: string) =>
    device.createComputePipeline({
      label: `pcg/${label}`,
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code, label: `pcg/${label}.wgsl` }),
        entryPoint: "main",
      },
    });
  return {
    dot: make("dot", DOT_SHADER),
    finalize: make("finalize", FINALIZE_SHADER),
    alpha: make("alpha", ALPHA_SHADER),
    beta: make("beta", BETA_SHADER),
    init: make("init", INIT_SHADER),
    updateX: make("updateX", UPDATE_X_SHADER),
    jacobi: make("jacobi", JACOBI_SHADER),
    updateP: make("updateP", UPDATE_P_SHADER),
    trueResidual: make("trueResidual", TRUE_RESIDUAL_SHADER),
  };
}
