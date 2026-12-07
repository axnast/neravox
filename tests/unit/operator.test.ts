import { describe, expect, it } from "vitest";
import { hex8Ke } from "../../src/core/hex8.ts";
import { buildMesh, nodeCoordinates } from "../../src/core/mesh.ts";
import { ElementScatterOperator } from "../../src/fem/cpu/elementScatter.ts";
import { cantilever3D } from "../../src/fem/problems/cantilever.ts";
import { asymmetry, denseSolve } from "../../src/solver/dense.ts";
import { norm } from "../../src/fem/operator.ts";

const grid = { nx: 3, ny: 3, nz: 3 };
const ke = hex8Ke();

function unmasked() {
  const mesh = buildMesh(grid);
  return { mesh, op: new ElementScatterOperator(mesh, ke, new Uint8Array(mesh.nDof)) };
}

function lcg(n: number): Float64Array {
  let seed = 123456789;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    seed = (1103515245 * seed + 12345) & 0x7fffffff;
    out[i] = seed / 0x7fffffff - 0.5;
  }
  return out;
}

describe("matrix-free operator", () => {
  it("annihilates all six rigid-body modes (G2.1)", () => {
    const { mesh, op } = unmasked();
    const coords = nodeCoordinates(grid);
    const modes: Array<(x: number, y: number, z: number) => [number, number, number]> = [
      () => [1, 0, 0],
      () => [0, 1, 0],
      () => [0, 0, 1],
      (_x, y, z) => [0, -z, y],
      (x, _y, z) => [z, 0, -x],
      (x, y, _z) => [-y, x, 0],
    ];
    const k = op.dense();
    let kNorm = 0;
    for (let i = 0; i < k.length; i++) kNorm += k[i]! * k[i]!;
    kNorm = Math.sqrt(kNorm);

    for (const mode of modes) {
      const u = new Float64Array(mesh.nDof);
      for (let n = 0; n < mesh.nNode; n++) {
        const [a, b, c] = mode(coords[3 * n]!, coords[3 * n + 1]!, coords[3 * n + 2]!);
        u[3 * n] = a;
        u[3 * n + 1] = b;
        u[3 * n + 2] = c;
      }
      const ku = new Float64Array(mesh.nDof);
      op.apply(u, ku);
      expect(norm(ku) / (kNorm * norm(u))).toBeLessThan(1e-12);
    }
  });

  it("matches an assembled dense K for a random vector (G2.2)", () => {
    const { mesh, op } = unmasked();
    const u = lcg(mesh.nDof);
    const ku = new Float64Array(mesh.nDof);
    op.apply(u, ku);
    const k = op.dense();
    const expected = new Float64Array(mesh.nDof);
    for (let i = 0; i < mesh.nDof; i++) {
      let s = 0;
      for (let j = 0; j < mesh.nDof; j++) s += k[i * mesh.nDof + j]! * u[j]!;
      expected[i] = s;
    }
    let num = 0;
    let den = 0;
    for (let i = 0; i < mesh.nDof; i++) {
      num += (ku[i]! - expected[i]!) ** 2;
      den += expected[i]! ** 2;
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-12);
  });

  it("assembles a symmetric operator (G2.3)", () => {
    const { mesh, op } = unmasked();
    expect(asymmetry(op.dense(), mesh.nDof)).toBeLessThan(1e-13);
  });

  it("rejects a penalty the implementation does not support", () => {
    const mesh = buildMesh(grid);
    expect(() => new ElementScatterOperator(mesh, ke, new Uint8Array(mesh.nDof), 1e-6, 2)).toThrow(
      /SIMP p=3/,
    );
  });

  it("masks fixed DOFs and conserves total force (G2.8)", () => {
    const p = cantilever3D(3, 3, 3);
    const op = new ElementScatterOperator(p.mesh, ke, p.fixed, p.Emin, p.penal);
    const diag = new Float64Array(p.mesh.nDof);
    op.diagonal(diag);
    const full = op.dense();
    // The unmasked K is needed for reactions; build it separately.
    const raw = new ElementScatterOperator(p.mesh, ke, new Uint8Array(p.mesh.nDof)).dense();
    const u = denseSolve(full, p.loads, p.mesh.nDof);
    for (let d = 0; d < p.mesh.nDof; d++) if (p.fixed[d]) expect(u[d]!).toBe(0);
    let reaction = 0;
    let applied = 0;
    for (let i = 0; i < p.mesh.nDof; i++) {
      applied += p.loads[i]!;
      if (!p.fixed[i]) continue;
      let ku = 0;
      for (let j = 0; j < p.mesh.nDof; j++) ku += raw[i * p.mesh.nDof + j]! * u[j]!;
      reaction += ku - p.loads[i]!;
    }
    expect(Math.abs(reaction + applied)).toBeLessThan(1e-9);
  });
});
