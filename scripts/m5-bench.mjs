/**
 * Milestone 5 gate measurements for the feature gates (G5.2-G5.4).
 *
 * G5.1 and G5.5 are measured by the 3D CLI (`solve:3d --project`, `--stl`);
 * this script covers passive regions, multiple load cases and symmetry, which
 * need problem setup the CLI does not expose.
 *
 * Usage:
 *   npm run m5:bench                # all feature gates
 *   npm run m5:bench -- --quick     # 16x8x8 for G5.2/G5.4 too
 */

import { cantilever3D } from "../src/fem/problems/cantilever.ts";
import { optimize3d, evaluateCompliance } from "../src/fem/simp3d.ts";
import { nodeIndex } from "../src/core/grid.ts";
import { applySymmetry, symmetryError } from "../src/sim/symmetry.ts";

const quick = process.argv.includes("--quick");
const ITERATIONS_PER_BETA = 12;
const BETA_STAGES = 6;

function log(gate, payload) {
  console.log(JSON.stringify({ gate, ...payload }));
}

function projected(iterations) {
  return { betas: [1, 2, 4, 8, 16, 32], iterationsPerBeta: Math.ceil(iterations / BETA_STAGES) };
}

function grayness(density) {
  let gray = 0;
  for (const r of density) if (r > 0.1 && r < 0.9) gray++;
  return gray / density.length;
}

/** Solid column on the clamped face, void patch on the top edge. */
function passiveMask(problem) {
  const { nx, ny, nz } = problem.grid;
  const mask = new Int8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) mask[0 + nx * (j + ny * k)] = 1;
  }
  // A symmetric-in-x void notch on the free end, one z-layer deep.
  const i0 = nx - 3;
  const i1 = 2;
  mask[i0 + nx * ((ny >> 1) + ny * (nz - 1))] = -1;
  mask[i1 + nx * ((ny >> 1) + ny * (nz - 1))] = -1;
  return mask;
}

function gate52() {
  const n = quick ? [16, 8, 8] : [32, 16, 16];
  const problem = cantilever3D(n[0], n[1], n[2], 0.3);
  const mask = passiveMask(problem);
  const iterations = quick ? 12 : 24;
  const result = optimize3d(problem, {
    maxIterations: iterations,
    projection: projected(iterations),
    // G5.2 asks for 1e-6 volume error; the signed volume constraint is enforced
    // on the projected field, so the bisection has to be that tight here.
    volumeTolerance: 1e-6,
    passive: mask,
  });
  let deviation = 0;
  let nPassive = 0;
  for (let e = 0; e < mask.length; e++) {
    const want = mask[e] === 1 ? 1 : mask[e] === -1 ? 0 : null;
    if (want === null) continue;
    nPassive++;
    deviation = Math.max(deviation, Math.abs(result.density[e] - want));
  }
  log("G5.2", {
    grid: n,
    iterations: result.history.length,
    iterationsPerBeta: Math.ceil(iterations / BETA_STAGES),
    passiveElements: nPassive,
    maxPassiveDeviation: deviation,
    volumeError: Math.abs(result.volume - 0.3),
    // Every design iteration ran its PCG to tolerance, or optimize3d throws.
    solverConverged: true,
    grayness: +grayness(result.density).toFixed(4),
  });
}

function gate53() {
  const problem = cantilever3D(16, 8, 8, 0.3);
  const { nx, ny, nz } = problem.grid;
  const nDof = problem.mesh.nDof;

  const loadZ = problem.loads.slice();
  const loadY = new Float64Array(nDof);
  const loadX = new Float64Array(nDof);
  const face = (ny + 1) * (nz + 1);
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const node = nodeIndex(problem.grid, nx, j, k);
      loadY[3 * node + 1] = 1 / face;
      loadX[3 * node + 0] = -1 / face;
    }
  }
  const cases = [loadZ, loadY, loadX];
  const iterations = 36;

  const designs = cases.map((single) =>
    optimize3d(problem, { maxIterations: iterations, projection: projected(iterations), loadCases: [single] }),
  );
  const multi = optimize3d(problem, {
    maxIterations: iterations,
    projection: projected(iterations),
    loadCases: cases,
  });

  const worst = (design) => Math.max(...evaluateCompliance(problem, design.density, cases));
  const singles = designs.map((d) => worst(d));
  const bestSingle = Math.min(...singles);
  const multiWorst = worst(multi);
  log("G5.3", {
    grid: [nx, ny, nz],
    iterations,
    singleWorst: singles.map((v) => +v.toFixed(4)),
    bestSingleWorst: +bestSingle.toFixed(4),
    multiWorst: +multiWorst.toFixed(4),
    ratio: +(multiWorst / bestSingle).toFixed(4),
  });
}

function gate54() {
  const n = quick ? [16, 8, 8] : [32, 16, 16];
  const problem = cantilever3D(n[0], n[1], n[2], 0.3);
  const iterations = quick ? 12 : 24;
  const run = (extra) =>
    optimize3d(problem, {
      maxIterations: iterations,
      projection: projected(iterations),
      ...extra,
    });

  // The gate's setup: a symmetric problem from the symmetric uniform start, so
  // the only difference between the runs is the symmetry plane.
  const symmetric = run({ symmetry: [1] });
  const free = run({});

  // Extra diagnostic, not part of the gate: from a deliberately asymmetric
  // start, the two runs settle into different local optima, so their
  // compliances are not expected to agree. It shows the mirror check is not
  // vacuous on a field that is not already symmetric.
  const nElem = problem.mesh.nElem;
  const start = new Float64Array(nElem);
  let seed = 20261203;
  for (let e = 0; e < nElem; e++) {
    seed = (1103515245 * seed + 12345) & 0x7fffffff;
    start[e] = 0.2 + 0.2 * (seed / 0x7fffffff);
  }
  const symmetricHot = run({ symmetry: [1], initialDensity: start });
  const freeHot = run({ initialDensity: start });

  log("G5.4", {
    grid: n,
    iterations,
    symmetricAsymmetry: symmetryError(symmetric.density, problem.grid, [1]),
    unconstrainedAsymmetry: symmetryError(free.density, problem.grid, [1]),
    symmetricCompliance: +symmetric.compliance.toFixed(4),
    unconstrainedCompliance: +free.compliance.toFixed(4),
    relativeDifference: +Math.abs(symmetric.compliance / free.compliance - 1).toFixed(4),
    diagnosticAsymmetricStart: {
      symmetricAsymmetry: symmetryError(symmetricHot.density, problem.grid, [1]),
      unconstrainedAsymmetry: symmetryError(freeHot.density, problem.grid, [1]),
      symmetricCompliance: +symmetricHot.compliance.toFixed(4),
      unconstrainedCompliance: +freeHot.compliance.toFixed(4),
      relativeDifference: +Math.abs(symmetricHot.compliance / freeHot.compliance - 1).toFixed(4),
    },
  });
}

const which = process.argv.slice(2).filter((a) => a.startsWith("--gate=")).map((a) => a.slice(7));
const gates = which.length > 0 ? which : ["52", "53", "54"];
for (const gate of gates) {
  if (gate === "52") gate52();
  else if (gate === "53") gate53();
  else if (gate === "54") gate54();
}
