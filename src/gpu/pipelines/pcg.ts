/** Device-side conjugate-gradient kernels. No host sync between iterations. */

/**
 * Compensated reduction shared by the dot kernels.
 *
 * WebGPU has no f64, so a plain f32 sum of a million terms loses most of its
 * low bits: the sum's magnitude outgrows each addend and later terms vanish.
 * These helpers keep a running (hi, lo) pair - hi is the ordinary sum, lo
 * carries the rounding error - which is worth ~2x the mantissa bits at
 * negligible cost. Only the two dot products use it (~1/500 of the flops), as
 * METHOD §7 escalation step 3 specifies.
 */
const COMPENSATED_WGSL = /* wgsl */ `
// Neumaier running compensation: one extra add per step, robust when the
// running sum is smaller than the addend (unlike classic Kahan).
fn neumaierAdd(hi: ptr<function, f32>, lo: ptr<function, f32>, x: f32) {
  let t = *hi + x;
  if (abs(*hi) >= abs(x)) {
    *lo = *lo + ((*hi - t) + x);
  } else {
    *lo = *lo + ((x - t) + *hi);
  }
  *hi = t;
}

// Knuth two-sum: returns (s, e) with s + e == a + b exactly in f32.
fn twoSum(a: f32, b: f32) -> vec2<f32> {
  let s = a + b;
  let bb = s - a;
  let e = (a - (s - bb)) + (b - bb);
  return vec2<f32>(s, e);
}

// Combine two compensated pairs without losing either compensation term.
fn combine(pa: vec2<f32>, pb: vec2<f32>) -> vec2<f32> {
  let s = twoSum(pa.x, pb.x);
  return vec2<f32>(s.x, pa.y + pb.y + s.y);
}
`;

const DOT_SHADER = /* wgsl */ `
struct DotParams { n: u32, nwg: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<uniform> params: DotParams;
@group(0) @binding(1) var<storage, read> a: array<f32>;
@group(0) @binding(2) var<storage, read> b: array<f32>;
// Two planes: partials[wg] is the sum, partials[nwg + wg] its compensation.
@group(0) @binding(3) var<storage, read_write> partials: array<f32>;
var<workgroup> tmpHi: array<f32, 64>;
var<workgroup> tmpLo: array<f32, 64>;

${COMPENSATED_WGSL}

@compute @workgroup_size(64)
fn main(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wg: vec3<u32>,
) {
  let stride = 64u * params.nwg;
  var hi = 0.0;
  var lo = 0.0;
  var i = wg.x * 64u + lid.x;
  loop {
    if (i >= params.n) { break; }
    neumaierAdd(&hi, &lo, a[i] * b[i]);
    i = i + stride;
  }
  tmpHi[lid.x] = hi;
  tmpLo[lid.x] = lo;
  workgroupBarrier();
  for (var off = 32u; off > 0u; off = off / 2u) {
    if (lid.x < off) {
      let c = combine(vec2<f32>(tmpHi[lid.x], tmpLo[lid.x]),
                      vec2<f32>(tmpHi[lid.x + off], tmpLo[lid.x + off]));
      tmpHi[lid.x] = c.x;
      tmpLo[lid.x] = c.y;
    }
    workgroupBarrier();
  }
  if (lid.x == 0u) { partials[wg.x] = tmpHi[0]; partials[params.nwg + wg.x] = tmpLo[0]; }
}
`;

const FINALIZE_SHADER = /* wgsl */ `
struct FinParams { nwg: u32, slot: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<uniform> params: FinParams;
@group(0) @binding(1) var<storage, read> partials: array<f32>;
@group(0) @binding(2) var<storage, read_write> scalars: array<f32>;
var<workgroup> tmpHi: array<f32, 64>;
var<workgroup> tmpLo: array<f32, 64>;

${COMPENSATED_WGSL}

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  let inRange = lid.x < params.nwg;
  tmpHi[lid.x] = select(0.0, partials[lid.x], inRange);
  tmpLo[lid.x] = select(0.0, partials[params.nwg + lid.x], inRange);
  workgroupBarrier();
  for (var off = 32u; off > 0u; off = off / 2u) {
    if (lid.x < off) {
      let c = combine(vec2<f32>(tmpHi[lid.x], tmpLo[lid.x]),
                      vec2<f32>(tmpHi[lid.x + off], tmpLo[lid.x + off]));
      tmpHi[lid.x] = c.x;
      tmpLo[lid.x] = c.y;
    }
    workgroupBarrier();
  }
  // The correction term is added back into the stored scalar, so callers keep
  // reading a single f32 per dot exactly as before.
  if (lid.x == 0u) { scalars[params.slot] = tmpHi[0] + tmpLo[0]; }
}
`;

const ALPHA_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> scalars: array<f32>;
@compute @workgroup_size(1) fn main() {
  // Once CG has converged, p·Kp underflows in f32, and with compensated dots
  // the curvature p·Kp can also come out slightly negative from rounding.
  // Either way alpha must not be computed: a non-positive denominator gives a
  // negative or huge step and the iteration diverges before the host notices
  // convergence. Stalling is the correct behaviour here.
  if (scalars[1] > 1e-20) { scalars[2] = scalars[0] / scalars[1]; }
  else { scalars[2] = 0.0; }
}
`;

const BETA_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> scalars: array<f32>;
@compute @workgroup_size(1) fn main() {
  // scalars[0] is r·z from the previous iteration, scalars[4] the new one.
  // Near convergence either can round to <= 0; a negative ratio is not a
  // descent direction. Restart (beta = 0, i.e. p = z) instead.
  if (scalars[0] > 1e-20 && scalars[4] > 0.0) { scalars[3] = scalars[4] / scalars[0]; }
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
