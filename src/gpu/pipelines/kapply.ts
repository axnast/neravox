/** Matrix-free hex8 K·u on the GPU: gather form in two dispatches. */

/**
 * The element stiffness matrix as a WGSL `const` array.
 *
 * It was a storage buffer. Every workgroup read all 576 values from global
 * memory on every dispatch, and a storage binding is one of the scarce slots a
 * kernel can use. As a compile-time constant the same numbers are available
 * without a binding and the compiler is free to fold them into the inner loop.
 *
 * The values are the f32 values the buffer held, formatted round-trip-exactly,
 * so the arithmetic is unchanged. Shader modules are cached per distinct matrix:
 * one per (h, nu) pair, and a run has one.
 */
const keModules = new Map<string, string>();

function f32Literal(x: number): string {
  // WGSL has no `1.0f`-free hex float literals; `toString` round-trips an f32
  // exactly and the renderer parses it as the same value.
  return Number.isFinite(x) ? String(x) : "0.0";
}

function keConstBlock(ke: Float32Array): string {
  const key = Array.from(ke).join(",");
  const cached = keModules.get(key);
  if (cached) return cached;
  const values: string[] = [];
  for (let i = 0; i < ke.length; i++) values.push(f32Literal(ke[i]!));
  const block = `const KE: array<f32, ${ke.length}> = array<f32, ${ke.length}>(${values.join(", ")});`;
  // A run has one matrix; a long-lived page could build a handful. Bound it so
  // a parameter sweep cannot grow it without limit.
  if (keModules.size > 8) keModules.clear();
  keModules.set(key, block);
  return block;
}

const computeShader = (ke: Float32Array) => /* wgsl */ `
struct Params { count: u32, pad0: u32, pad1: u32, pad2: u32 };

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> edof: array<u32>;
@group(0) @binding(2) var<storage, read> factors: array<f32>;
@group(0) @binding(3) var<storage, read> u: array<f32>;
@group(0) @binding(4) var<storage, read_write> partial: array<f32>;

${keConstBlock(ke)}

// One workgroup of 64 threads handles 64 elements. The element index table is
// loaded into workgroup memory once per workgroup, which turns 24 per-element
// index reads into 24/64ths of one. 6144 bytes, inside the 16 KiB
// workgroup-storage floor every WebGPU device guarantees.
var<workgroup> edofTile: array<u32, 1536>;

@compute @workgroup_size(64)
fn main(
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wg: vec3<u32>,
) {
  let base = wg.x * 64u;
  for (var i = lid.x; i < 1536u; i = i + 64u) {
    let e = base + i / 24u;
    if (e < params.count) { edofTile[i] = edof[e * 24u + i % 24u]; } else { edofTile[i] = 0u; }
  }
  workgroupBarrier();

  let e = base + lid.x;
  if (e >= params.count) { return; }
  let f = factors[e];
  let off = lid.x * 24u;
  var ue: array<f32, 24>;
  for (var a = 0u; a < 24u; a = a + 1u) { ue[a] = u[edofTile[off + a]]; }
  for (var a = 0u; a < 24u; a = a + 1u) {
    var s = 0.0;
    for (var b = 0u; b < 24u; b = b + 1u) { s = s + KE[a * 24u + b] * ue[b]; }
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

export function createApplyPipelines(device: GPUDevice, ke: Float32Array): ApplyPipelines {
  const module = (code: string, label: string) => device.createShaderModule({ code, label });
  return {
    compute: device.createComputePipeline({
      label: "kapply/compute",
      layout: "auto",
      compute: {
        module: module(computeShader(ke), "kapply/compute.wgsl"),
        entryPoint: "main",
      },
    }),
    reduce: device.createComputePipeline({
      label: "kapply/reduce",
      layout: "auto",
      compute: { module: module(REDUCE_SHADER, "kapply/reduce.wgsl"), entryPoint: "main" },
    }),
  };
}
