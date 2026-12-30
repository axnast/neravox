import { describe, expect, it } from "vitest";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { MultigridHierarchy } from "../../../src/solver/multigrid/hierarchy.ts";

/**
 * Symmetry and positive-definiteness of the V-cycle preconditioner M.
 *
 * This replaces the 0.2.0 probe that recorded ~1% Euclidean / ~5% A-inner
 * asymmetry and left G4.3/G4.4 as "empirical only". The probe put non-zero
 * entries on fixed DOFs: K is the identity on those rows, but the smoother
 * damps them, so <Mu, v> != <u, Mv> whenever u or v is non-zero there, and the
 * fixed entries also leaked into the free block. PCG never produces such a
 * residual (b is zero on fixed DOFs and K's fixed rows are the identity).
 *
 * `apply` now zeros fixed entries going in and restores the identity coming
 * out, so the preconditioner is symmetric on the whole space. The tests below
 * measure that directly: an explicit free-block matrix on 4^3, and vector
 * probes on 8^3.
 */
function freeBlock(mg: MultigridHierarchy, fixed: Uint8Array): Float64Array {
  const n = mg.size;
  const free: number[] = [];
  for (let i = 0; i < n; i++) if (!fixed[i]) free.push(i);
  const m = new Float64Array(free.length * free.length);
  const e = new Float64Array(n);
  const out = new Float64Array(n);
  for (let a = 0; a < free.length; a++) {
    e.fill(0);
    e[free[a]!] = 1;
    mg.apply(e, out);
    for (let b = 0; b < free.length; b++) m[b * free.length + a] = out[free[b]!]!;
  }
  return m;
}

function noisyDensity(nElem: number): Float64Array {
  const rho = new Float64Array(nElem);
  let s = 7;
  for (let i = 0; i < nElem; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    rho[i] = 0.05 + 0.9 * (s / 4294967296);
  }
  return rho;
}

function rand(n: number, seed: number): Float64Array {
  const a = new Float64Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    a[i] = s / 4294967296 - 0.5;
  }
  return a;
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

describe("V-cycle preconditioner symmetry", () => {
  it("is symmetric to round-off on the free block (explicit matrix, 4^3)", () => {
    for (const noisy of [false, true]) {
      const p = cantilever3D(4, 4, 4, 0.3);
      const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h);
      mg.setDensity(noisy ? noisyDensity(p.mesh.nElem) : new Float64Array(p.mesh.nElem).fill(0.3));
      const m = freeBlock(mg, p.fixed);
      const dim = Math.round(Math.sqrt(m.length));
      let asym = 0;
      let scale = 0;
      for (let b = 0; b < dim; b++) {
        for (let a = 0; a < dim; a++) {
          asym = Math.max(asym, Math.abs(m[b * dim + a]! - m[a * dim + b]!));
          scale = Math.max(scale, Math.abs(m[b * dim + a]!));
        }
      }
      expect(asym / scale).toBeLessThan(1e-12);
    }
  }, 120_000);

  it("is symmetric to round-off on the whole space at 8^3 (uniform and noisy)", () => {
    for (const noisy of [false, true]) {
      const p = cantilever3D(8, 8, 8, 0.3);
      const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h);
      mg.setDensity(noisy ? noisyDensity(p.mesh.nElem) : new Float64Array(p.mesh.nElem).fill(0.3));
      const n = mg.size;
      for (let t = 0; t < 3; t++) {
        const u = rand(n, 10 + t);
        const v = rand(n, 20 + t);
        const mu = new Float64Array(n);
        const mv = new Float64Array(n);
        mg.apply(u, mu);
        mg.apply(v, mv);
        const a = dot(mu, v);
        const b = dot(u, mv);
        expect(Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b))).toBeLessThan(1e-12);
      }
    }
  }, 120_000);

  it("maps fixed rows to the identity, so no fixed entry leaks into the free block", () => {
    const p = cantilever3D(8, 8, 8, 0.3);
    const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h);
    mg.setDensity(new Float64Array(p.mesh.nElem).fill(0.3));
    const n = mg.size;
    const u = rand(n, 1);
    const out = new Float64Array(n);
    mg.apply(u, out);
    for (let i = 0; i < n; i++) if (p.fixed[i]) expect(out[i]).toBe(u[i]);
    // And a residual that is zero on fixed DOFs stays zero there.
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) r[i] = p.fixed[i] ? 0 : u[i]!;
    mg.apply(r, out);
    for (let i = 0; i < n; i++) if (p.fixed[i]) expect(out[i]).toBe(0);
  }, 60_000);

  it("is positive definite on the free block: <x, Mx> > 0", () => {
    const p = cantilever3D(8, 8, 8, 0.3);
    const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h);
    mg.setDensity(new Float64Array(p.mesh.nElem).fill(0.3));
    const n = mg.size;
    const r = new Float64Array(n);
    const mr = new Float64Array(n);
    for (let t = 0; t < 6; t++) {
      const u = rand(n, 100 + t);
      for (let i = 0; i < n; i++) r[i] = p.fixed[i] ? 0 : u[i]!;
      mg.apply(r, mr);
      expect(dot(r, mr)).toBeGreaterThan(0);
    }
  }, 60_000);
});
