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
 *   node --experimental-strip-types scripts/mg-bench.mjs --only=G4.3,G4.4  # selected gates
 *   node --experimental-strip-types scripts/mg-bench.mjs --only=G4.3 --verbose  # live PCG lines
 *
 * The convergence factor rho is ‖r_{k+1}‖/‖r_k‖ averaged over iterations 5..20
 * of MG used as a standalone solver, skipping samples at the 1e-12 residual
 * floor (the gate definition's "iterations 5-20" predates the f64 floor).
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cantilever3D } from "../src/fem/problems/cantilever.ts";
import { MultigridHierarchy } from "../src/solver/multigrid/hierarchy.ts";
import { ElementScatterOperator } from "../src/fem/cpu/elementScatter.ts";
import { hex8Ke } from "../src/core/hex8.ts";
import { pcg } from "../src/solver/cg.ts";

const args = process.argv.slice(2);
const QUICK = args.includes("--quick");
const nAt = args.indexOf("--n");
const N = nAt >= 0 ? Number(args[nAt + 1]) : 128;
if (!Number.isFinite(N) || N < 2) {
  console.error(`mg-bench: --n needs a grid size >= 2, got ${args[nAt + 1]}`);
  process.exit(1);
}
const onlyArg = args.find((a) => a.startsWith("--only="));
const VERBOSE = args.includes("--verbose");
const ONLY = onlyArg
  ? new Set(
      onlyArg
        .slice("--only=".length)
        .split(",")
        .map((s) => s.trim().toUpperCase()),
    )
  : null;
const GATES = ["G4.1", "G4.2", "G4.3", "G4.4"];
for (const gate of ONLY ?? []) {
  if (!GATES.includes(gate)) {
    console.error(`mg-bench: unknown gate ${gate}; use ${GATES.join(", ")}`);
    process.exit(1);
  }
}
/** Gate selector: no argument runs everything; `--only` runs the listed gates. */
const wants = (gate) => !ONLY || ONLY.has(gate);
const GOLDEN = JSON.parse(
  readFileSync(new URL("../tests/golden/cantilever-3d.json", import.meta.url), "utf8"),
);

function git(args) {
  try {
    return execFileSync("git", args, {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

const GIT_SHA = git(["rev-parse", "HEAD"]);
// Benchmark outputs are untracked files under bench/; they must not mark the
// source tree dirty. Only tracked modifications change the provenance flag.
const GIT_DIRTY = git(["status", "--porcelain", "--untracked-files=no"]).length > 0;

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
  console.log(JSON.stringify({ gitSha: GIT_SHA || null, dirty: GIT_DIRTY, ...record }));
}

// G4.1: uniform density, V-cycle convergence factor.
for (const n of wants("G4.1") ? (QUICK ? [32] : [32, N]) : []) {
  const p = cantilever3D(n, n, n);
  const setupT0 = Date.now();
  const mg = makeHierarchy(p, new Float64Array(p.mesh.nElem).fill(1));
  const setupMs = Date.now() - setupT0;

  const convergenceT0 = Date.now();
  const { rho, samples, res } = convergenceFactor(mg, p);
  const convergenceMs = Date.now() - convergenceT0;

  const pcgT0 = Date.now();
  const solve = pcg(mg.levels[0].op, p.loads, mg, { tolerance: 1e-6, maxIterations: 200 });
  const pcgMs = Date.now() - pcgT0;

  // Clean warmed-up V-cycle timing: no hierarchy setup, no `op.apply`, no PCG.
  const timedX = new Float64Array(p.mesh.nDof);
  const warmX = new Float64Array(p.mesh.nDof);
  mg.vcycle(0, p.loads, warmX); // warm caches / pipelines; not timed
  const vcycleT0 = Date.now();
  const TIMED_VCYCLES = 20;
  for (let k = 0; k < TIMED_VCYCLES; k++) {
    timedX.fill(0);
    mg.vcycle(0, p.loads, timedX);
  }
  const timedMs = Date.now() - vcycleT0;

  emit({
    gate: "G4.1",
    n,
    levels: mg.levels.length,
    rho: +rho.toFixed(4),
    samples,
    residuals: res.map((r) => +r.toExponential(3)),
    pcgMgIters: solve.iterations,
    pcgMgRes: +solve.residual.toExponential(2),
    pcgMgConverged: solve.converged,
    setupMs,
    convergenceMs,
    pcgMs,
    msPerVcycle: +(timedMs / TIMED_VCYCLES).toFixed(2),
    timedVcycles: TIMED_VCYCLES,
    timingNote: "msPerVcycle times warmed-up mg.vcycle only; setup/PCG separate",
  });
}

// G4.2: high-contrast SIMP field, standalone V-cycle convergence factor.
// 2026-12-04: the coarse solve is now PCG on A_c preconditioned by the rest of
// the hierarchy (40 iterations, converges to ~3e-11), so the top level is a
// two-grid method with a near-exact coarse correction. Without this, the
// multilevel factor is ~0.80 and the coarse V-cycle stagnation of the old
// density-restriction order dominates.
for (const n of wants("G4.2") ? (QUICK ? [16] : [16, 32]) : []) {
  const p = cantilever3D(n, n, n, 0.3);
  const mg = makeHierarchy(p, mapDensity(n, n, n), { coarseIters: 40 });
  const { rho, samples } = convergenceFactor(mg, p);
  emit({ gate: "G4.2", n, rho: +rho.toFixed(4), samples, coarseIters: 40 });
}

// G4.3: PCG-MG iterations to 1e-6 at 32^3 + large grid (contrast field).
// `coarseIters=0` here, unlike standalone G4.2 (`coarseIters=40`). Pair is in
// one run on one commit with identical problem/settings; growth = large/base.
{
  const baselineN = 32;
  const g43Ns = !wants("G4.3")
    ? []
    : QUICK
      ? [baselineN]
      : Array.from(new Set([baselineN, N])).sort((a, b) => a - b);
  const g43Records = [];

  function measureG43(n) {
    const p = cantilever3D(n, n, n, 0.3);
    if (VERBOSE) console.log(`# G4.3 n=${n}: building hierarchy`);
    const mg = makeHierarchy(p, mapDensity(n, n, n)); // default coarseIters=0
    if (VERBOSE) console.log(`# G4.3 n=${n}: solving with PCG-MG`);
    const solve = pcg(mg.levels[0].op, p.loads, mg, {
      tolerance: 1e-6,
      maxIterations: 500,
      onIteration: VERBOSE
        ? (iteration, residual) =>
            console.log(`# G4.3 n=${n} iter=${iteration} res=${residual.toExponential(3)}`)
        : undefined,
    });
    return {
      n,
      pcgMgIters: solve.iterations,
      pcgMgRes: +solve.residual.toExponential(2),
      pcgMgResidual: solve.residual,
      converged: solve.converged,
    };
  }

  for (const n of g43Ns) {
    const record = measureG43(n);
    g43Records.push(record);
    emit({
      gate: "G4.3",
      ...record,
      baselineN,
      coarseIters: 0,
      tolerance: 1e-6,
      maxIterations: 500,
      contrastField: true,
      pairedRun: !QUICK,
      pairRole: n === baselineN ? "baseline-32" : "large",
    });
  }

  if (!QUICK && N !== baselineN) {
    const base = g43Records.find((r) => r.n === baselineN);
    const large = g43Records.find((r) => r.n === N);
    if (base && large) {
      const growth = base.pcgMgIters > 0 ? large.pcgMgIters / base.pcgMgIters : null;
      emit({
        gate: "G4.3-pair",
        baselineN,
        largeN: N,
        baselineIters: base.pcgMgIters,
        largeIters: large.pcgMgIters,
        baselineConverged: base.converged,
        largeConverged: large.converged,
        baselineResidual: base.pcgMgResidual,
        largeResidual: large.pcgMgResidual,
        growth,
        iterationLimitAtLargeN: 20,
        growthLimitFrom32: 1.5,
        meetsLargeIterationBudget: large.pcgMgIters <= 20,
        meetsGrowthBudget: growth !== null && growth <= 1.5,
        registeredPair: N === 128,
        sameCommit: true,
        sameSettings: true,
        coarseIters: 0,
        tolerance: 1e-6,
        maxIterations: 500,
      });
    }
  }
}

// G4.4: MG-PCG vs Jacobi-PCG accuracy at 64^3 (contrast field).
if (wants("G4.4")) {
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
