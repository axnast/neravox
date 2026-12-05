#!/usr/bin/env node
/**
 * Milestone 6, G6.1: one no-tuning evaluation pass over the held-out set.
 *
 * The four problems are defined in `docs/gates/milestone-6.md`; they were
 * registered (and the last two contradictions corrected) before this script was
 * ever run. Nothing here tunes a parameter per problem: every case uses the
 * shipped app defaults, and the only per-case input is the registered geometry.
 *
 * Usage:
 *   npm run m6:heldout                # full held-out pass, writes records + STL
 *   npm run m6:heldout -- --quick     # tiny grids, prints only, writes nothing
 *   npm run m6:heldout -- --only=H2   # a single case (debugging only)
 *
 * A full pass writes one `bench/results/heldout-*.json` record per problem and
 * one STL per problem under `bench/stl/`. The `--quick` path is for smoke tests
 * and never creates a record, so a quick run cannot be mistaken for evidence.
 */

import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bridge3D } from "../src/fem/problems/bridge.ts";
import { lBracket3D, lBracketMask } from "../src/fem/problems/lBracket.ts";
import { torsionBlock3D } from "../src/fem/problems/torsionBlock.ts";
import { mountingPlate3D } from "../src/fem/problems/mountingPlate.ts";
import { optimize3d } from "../src/fem/simp3d.ts";
import { extractSurface } from "../src/export/marchingTets.ts";
import { meshStats, watertightProblems } from "../src/export/meshStats.ts";
import { toBinaryStl, parseBinaryStl } from "../src/export/stl.ts";

const QUICK = process.argv.includes("--quick");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length);
const ITERATIONS = QUICK ? 12 : 72;
const ITERATIONS_PER_BETA = QUICK ? 2 : 12;

/** Shipped app defaults (docs/gates/milestone-6.md, "Frozen shipped pipeline"). */
const SHIPPED = {
  maxIterations: ITERATIONS,
  projection: { betas: [1, 2, 4, 8, 16, 32], iterationsPerBeta: ITERATIONS_PER_BETA },
  cgTolerance: 1e-4,
  cgMaxIterations: 2000,
  volumeTolerance: 1e-4,
};

const CASES = [
  { id: "H1", slug: "bridge", quick: [16, 8, 4], build: (n) => (n ? bridge3D(...n) : bridge3D()) },
  {
    id: "H2",
    slug: "l-bracket",
    quick: [16, 16, 8],
    build: (n) => (n ? lBracket3D(...n) : lBracket3D()),
    passive: true,
  },
  {
    id: "H3",
    slug: "torsion-block",
    quick: [16, 8, 8],
    build: (n) => (n ? torsionBlock3D(...n) : torsionBlock3D()),
  },
  {
    id: "H4",
    slug: "mounting-plate",
    quick: [16, 16, 4],
    build: (n) => (n ? mountingPlate3D(...n) : mountingPlate3D()),
  },
];

function gitSha() {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

const SHA = gitSha();
const STAMP = new Date().toISOString();

function grayness(density) {
  let gray = 0;
  for (const r of density) if (r > 0.1 && r < 0.9) gray++;
  return gray / density.length;
}

function summarize(id, slug, problem, result, passive) {
  const grid = problem.grid;
  const { nx, ny, nz } = grid;
  let fixedDof = 0;
  for (const f of problem.fixed) fixedDof += f;

  const volume = result.volume;
  const mesh = extractSurface(result.density, grid, problem.h, 0.5, 0);
  const stats = meshStats(mesh);
  const bytes = toBinaryStl(mesh);
  const reStats = meshStats(parseBinaryStl(bytes));
  const fieldVolume = result.density.reduce((a, b) => a + b, 0) * problem.h ** 3;
  const volumeErrorPct = fieldVolume > 0 ? (stats.volume / fieldVolume - 1) * 100 : Infinity;
  const reVolumeErrorPct = fieldVolume > 0 ? (reStats.volume / fieldVolume - 1) * 100 : Infinity;

  let passiveReport = null;
  if (passive) {
    let maxDeviation = 0;
    let passiveElements = 0;
    for (let e = 0; e < passive.length; e++) {
      if (passive[e] === 0) continue;
      passiveElements++;
      const want = passive[e] === 1 ? 1 : 0;
      maxDeviation = Math.max(maxDeviation, Math.abs(result.density[e] - want));
    }
    let materialCount = 0;
    for (const m of passive) if (m !== -1) materialCount++;
    let materialDensity = 0;
    for (let e = 0; e < passive.length; e++)
      if (passive[e] !== -1) materialDensity += result.density[e];
    const materialVolumeFraction = materialDensity / materialCount;
    passiveReport = {
      passiveElements,
      maxPassiveDeviation: maxDeviation,
      materialElements: materialCount,
      materialVolumeFraction,
    };
  }

  const overflow = watertightProblems(mesh);
  return {
    tool: "neravox",
    schema: 1,
    kind: "solve",
    timestamp: STAMP,
    heldOut: true,
    gate: "G6.1",
    gitSha: SHA,
    heldOutId: id,
    problem: slug,
    grid: `${nx}x${ny}x${nz}`,
    elements: problem.mesh.nElem,
    dof: problem.mesh.nDof - fixedDof,
    h: problem.h,
    iterations: result.history.length,
    cgIterations: result.cgIterations,
    /** optimize3d throws if any PCG solve misses tolerance, so reaching here is convergence. */
    solverConverged: true,
    designChangeConverged: result.converged,
    ms: result.ms,
    compliance: result.compliance,
    volumeFraction: volume,
    targetVolumeFraction: problem.volfrac,
    volumeError: Math.abs(volume - problem.volfrac),
    grayness: +grayness(result.density).toFixed(6),
    adapter: { description: "CPU f64 reference (Node)" },
    fallbackAdapter: false,
    passive: passiveReport,
    mesh: {
      triangles: stats.triangleCount,
      vertices: stats.vertexCount,
      boundaryEdges: stats.boundaryEdges,
      nonManifoldEdges: stats.nonManifoldEdges,
      duplicateTriangles: stats.duplicateTriangles,
      stlBytes: bytes.length,
      volume: stats.volume,
      fieldVolume,
      volumeErrorPct: +volumeErrorPct.toFixed(4),
      roundTripVolumeErrorPct: +reVolumeErrorPct.toFixed(4),
      watertight: overflow.length === 0,
      problems: overflow,
    },
    provenance: {
      gitSha: SHA,
      device: "CPU",
      adapterInfo: null,
      limits: null,
      runtime: `node ${process.version} ${process.platform} ${process.arch}`,
      date: STAMP,
      command: "npm run m6:heldout",
      pipeline: SHIPPED,
    },
  };
}

function runCase(c) {
  const dims = QUICK ? c.quick : undefined;
  const problem = c.build(dims);
  const passive = c.passive ? lBracketMask(problem.grid) : undefined;
  const result = optimize3d(problem, { ...SHIPPED, passive });
  const record = summarize(c.id, c.slug, problem, result, passive);
  console.log(JSON.stringify(record));

  const mesh = extractSurface(result.density, problem.grid, problem.h, 0.5, 0);
  if (!QUICK) {
    const dir = path.join(process.cwd(), "bench", "stl");
    mkdirSync(dir, { recursive: true });
    const stlPath = path.join(dir, `${c.slug}.stl`);
    writeFileSync(stlPath, toBinaryStl(mesh));
    console.error(`  wrote ${path.relative(process.cwd(), stlPath)}`);
  }
  return record;
}

const selected = only ? CASES.filter((c) => c.id === only || c.slug === only) : CASES;
if (selected.length === 0) {
  console.error(`m6:heldout: unknown case ${only}`);
  process.exit(1);
}

const records = [];
for (const c of selected) {
  console.error(`\n[${c.id}] ${c.slug}${QUICK ? " (quick, not evidence)" : ""}`);
  records.push(runCase(c));
}

if (!QUICK) {
  const dir = path.join(process.cwd(), "bench", "results");
  mkdirSync(dir, { recursive: true });
  for (const r of records) {
    const name = `heldout-${r.problem}-${STAMP.replace(/[:.]/g, "-")}.json`;
    writeFileSync(path.join(dir, name), JSON.stringify(r, null, 2) + "\n");
    console.error(`  wrote bench/results/${name}`);
  }
}
