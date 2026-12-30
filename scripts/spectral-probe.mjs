#!/usr/bin/env node
/**
 * How much of `MultigridHierarchy.setDensity` is the Chebyshev spectral
 * estimate, at the grid where it used to dominate.
 *
 * 0.2.0 reuses the per-level weights until the density at that level moves by
 * more than `SPECTRAL_REUSE_TOLERANCE`. This prints the cold (estimate) and warm
 * (reuse) costs side by side, so the saving is a measurement rather than a
 * claim. Prints JSON; writes nothing.
 *
 *   node --experimental-strip-types --no-warnings scripts/spectral-probe.mjs [--grid=64]
 */
import { cantilever3D } from "../src/fem/problems/cantilever.ts";
import { MultigridHierarchy, SPECTRAL_REUSE_TOLERANCE } from "../src/solver/multigrid/hierarchy.ts";

const GRID_ARG = process.argv.find((a) => a.startsWith("--grid="));
const SIDE = GRID_ARG ? Number(GRID_ARG.slice("--grid=".length)) : 64;

const problem = cantilever3D(SIDE, SIDE, SIDE, 0.3);
const mg = new MultigridHierarchy(
  problem.mesh,
  problem.fixed,
  problem.Emin,
  problem.penal,
  problem.h,
);
const n = problem.mesh.nElem;

// Two density fields well inside the reuse tolerance of each other.
const cold = new Float64Array(n).fill(0.3);
const warm = new Float64Array(n);
for (let e = 0; e < n; e++) warm[e] = 0.3 + 0.001 * Math.sin(e);
const moved = new Float64Array(n);
for (let e = 0; e < n; e++) moved[e] = e % 2 === 0 ? 0.2 : 0.9;

const t0 = performance.now();
mg.setDensity(cold);
const coldMs = performance.now() - t0;
const estimatesAfterCold = mg.spectralEstimates;

const t1 = performance.now();
mg.setDensity(warm);
const warmMs = performance.now() - t1;
const estimatesAfterWarm = mg.spectralEstimates;

const t2 = performance.now();
mg.setDensity(moved);
const movedMs = performance.now() - t2;

console.log(
  JSON.stringify(
    {
      grid: `${SIDE}^3`,
      elements: n,
      levels: mg.levels.length,
      reuseTolerance: SPECTRAL_REUSE_TOLERANCE,
      coldMs: Math.round(coldMs),
      warmMs: Math.round(warmMs),
      movedMs: Math.round(movedMs),
      estimatesAfterCold,
      estimatesAfterWarm,
      estimatesAfterMoved: mg.spectralEstimates,
      speedup: Number((coldMs / Math.max(1, warmMs)).toFixed(1)),
    },
    null,
    2,
  ),
);
