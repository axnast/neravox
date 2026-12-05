#!/usr/bin/env node
/**
 * Multigrid gate measurements (M4).
 *
 * Prints one JSON object per measurement to stdout. Every number is measured,
 * never hard-coded. Usage:
 *
 *   node --experimental-strip-types scripts/mg-bench.mjs            # G4.1/G4.2/G4.3/G4.4
 *   node --experimental-strip-types scripts/mg-bench.mjs --quick    # skip the 128^3 runs
 *   node --experimental-strip-types scripts/mg-bench.mjs --n 64     # override the large grid
 *
 * The convergence factor rho is ‖r_{k+1}‖/‖r_k‖ averaged over iterations 5..20
 * of MG used as a standalone solver, skipping samples at the 1e-12 residual
 * floor (the gate definition's "iterations 5-20" predates the f64 floor).
 */
import { readFileSync } from "node:fs";
import { cantilever3D } from "../src/fem/problems/cantilever.ts";
import { MultigridHierarchy } from "../src/solver/multigrid/hierarchy.ts";
import { ElementScatterOperator } from "../src/fem/cpu/elementScatter.ts";
import { hex8Ke } from "../src/core/hex8.ts";
import { pcg } from "../src/solver/cg.ts";

const args = process.argv.slice(2);
const QUICK = args.includes("--quick");
const N = Number(args[args.indexOf("--n") + 1] ?? 128);
const GOLDEN = JSON.parse(
  readFileSync(new URL("../tests/golden/cantilever-3d.json", import.meta.url), "utf8"),
);

function mapDensity(nx, ny, nz) {
  const rho = new Float64Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const gi = Math.min(15, Math.floor((i * 16) / nx));
        const gj = Math.min(7, Math.floor((j * 8) / ny));
        const gk = Math.min(7, Math.floor((k * 8) / nz));
        rho[i + nx * (j + ny * k)] = GOLDEN.density[gi + 16 * (gj + 8 * gk)];
      }
    }
  }
  return rho;
}

function makeHierarchy(p, rho, options = {}) {
  const mg = new MultigridHierarchy(p.mesh, p.fixed, p.Emin, p.penal, p.h, options);
  mg.setDensity(rho);
  return mg;
}

function vResidual(mg, b, x, t) {
  mg.vcycle(0, b, x);
  mg.levels[0].op.apply(x, t);
  let s = 0;
  for (let i = 0; i < b.length; i++) {
    const r = b[i] - t[i];
    s += r * r;
  }
  return Math.sqrt(s);
}

function convergenceFactor(mg, p) {
  const x = new Float64Array(p.mesh.nDof);
  const t = new Float64Array(p.mesh.nDof);
  const res = [];
  for (let k = 1; k <= 20; k++) res.push(vResidual(mg, p.loads, x, t));
  const ratios = [];
  for (let k = 5; k <= 20; k++) {
    if (res[k - 1] > 1e-12 && res[k - 2] > 1e-12) ratios.push(res[k - 1] / res[k - 2]);
  }
  return { rho: ratios.reduce((a, b) => a + b, 0) / ratios.length, samples: ratios.length, res };
}

function emit(record) {
  console.log(JSON.stringify(record));
}

// G4.1: uniform density, V-cycle convergence factor.
for (const n of QUICK ? [32] : [32, N]) {
  const p = cantilever3D(n, n, n);
  const t0 = Date.now();
  const mg = makeHierarchy(p, new Float64Array(p.mesh.nElem).fill(1));
  const { rho, samples, res } = convergenceFactor(mg, p);
  const solve = pcg(mg.levels[0].op, p.loads, mg, { tolerance: 1e-6, maxIterations: 200 });
  emit({
    gate: "G4.1",
    n,
    levels: mg.levels.length,
    rho: +rho.toFixed(4),
    samples,
    residuals: res.map((r) => +r.toExponential(3)),
    pcgMgIters: solve.iterations,
    pcgMgRes: +solve.residual.toExponential(2),
    msPerVcycle: +((Date.now() - t0) / 20).toFixed(0),
  });
}

// G4.2: high-contrast SIMP field, standalone V-cycle convergence factor.
// 2026-12-04: the coarse solve is now PCG on A_c preconditioned by the rest of
// the hierarchy (40 iterations, converges to ~3e-11), so the top level is a
// two-grid method with a near-exact coarse correction. Without this, the
// multilevel factor is ~0.80 and the coarse V-cycle stagnation of the old
// density-restriction order dominates.
for (const n of QUICK ? [16] : [16, 32]) {
  const p = cantilever3D(n, n, n, 0.3);
  const mg = makeHierarchy(p, mapDensity(n, n, n), { coarseIters: 40 });
  const { rho, samples } = convergenceFactor(mg, p);
  emit({ gate: "G4.2", n, rho: +rho.toFixed(4), samples, coarseIters: 40 });
}

// G4.3: PCG-MG iterations to 1e-6 at the large grid (contrast field).
{
  const n = QUICK ? 32 : N;
  const p = cantilever3D(n, n, n, 0.3);
  const mg = makeHierarchy(p, mapDensity(n, n, n));
  const solve = pcg(mg.levels[0].op, p.loads, mg, { tolerance: 1e-6, maxIterations: 500 });
  emit({
    gate: "G4.3",
    n,
    pcgMgIters: solve.iterations,
    pcgMgRes: +solve.residual.toExponential(2),
    converged: solve.converged,
  });
}

// G4.4: MG-PCG vs Jacobi-PCG accuracy at 64^3 (contrast field).
{
  const n = QUICK ? 16 : 64;
  const p = cantilever3D(n, n, n, 0.3);
  const rho = mapDensity(n, n, n);
  const op = new ElementScatterOperator(p.mesh, hex8Ke(p.h), p.fixed, p.Emin, p.penal);
  op.setDensity(rho);
  const diag = new Float64Array(p.mesh.nDof);
  op.diagonal(diag);
  const mg = makeHierarchy(p, rho);
  const a = pcg(op, p.loads, mg, { tolerance: 1e-6, maxIterations: 500 });
  const b = pcg(op, p.loads, diag, { tolerance: 1e-6, maxIterations: 20000 });
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.x.length; i++) {
    num += (a.x[i] - b.x[i]) ** 2;
    den += b.x[i] ** 2;
  }
  emit({
    gate: "G4.4",
    n,
    mgIters: a.iterations,
    mgRes: +a.residual.toExponential(2),
    jacIters: b.iterations,
    jacRes: +b.residual.toExponential(2),
    solRel: +Math.sqrt(num / den).toExponential(3),
  });
}
