/** Dev CLI for the 3D matrix-free solver. Not bundled into the web app. */

import { writeFileSync } from "node:fs";
import { cantilever3D } from "../../fem/problems/cantilever.ts";
import { optimize3d } from "../../fem/simp3d.ts";
import { extractSurface } from "../../export/marchingTets.ts";
import { meshStats } from "../../export/meshStats.ts";
import { toBinaryStl } from "../../export/stl.ts";

interface ProcessLike {
  argv: string[];
}
const argv = (
  (globalThis as typeof globalThis & { process?: ProcessLike }).process?.argv ?? []
).slice(2);

function option(name: string, fallback: string): string {
  const direct = argv.find((a) => a.startsWith(`--${name}=`));
  if (direct) return direct.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? (argv[at + 1] ?? fallback) : fallback;
}

const nx = Number(option("nx", "32"));
const ny = Number(option("ny", "16"));
const nz = Number(option("nz", "16"));
const iterations = Number(option("iterations", "100"));
const volfrac = Number(option("volfrac", "0.3"));
const h = Number(option("h", "1"));
const asJson = argv.includes("--json");
const multigrid = argv.includes("--multigrid");
const project = argv.includes("--project");
const betas = option("betas", "1,2,4,8,16,32").split(",").map(Number);
const iterationsPerBeta = Number(option("iters-per-beta", "10"));

const problem = cantilever3D(nx, ny, nz, volfrac, h);
const result = optimize3d(problem, {
  maxIterations: iterations,
  multigrid,
  projection: project ? { betas, iterationsPerBeta } : undefined,
  onIteration: (record, cg) => {
    if (asJson) return;
    console.log(
      ` It.:${String(record.iteration).padStart(5)}` +
        ` Obj.:${record.compliance.toFixed(4).padStart(12)}` +
        ` Vol.:${record.volume.toFixed(3).padStart(7)}` +
        ` ch.:${record.change.toFixed(3).padStart(7)}` +
        ` CG:${String(cg).padStart(5)}` +
        (record.beta ? ` β:${String(record.beta).padStart(3)}` : ""),
    );
  },
});

let gray = 0;
for (const r of result.density) if (r > 0.1 && r < 0.9) gray++;
gray /= result.density.length;

const payload = JSON.stringify({
  grid: [nx, ny, nz],
  h,
  iterations: result.history.length,
  compliance: result.compliance,
  volume: result.volume,
  grayness: gray,
  cgIterations: result.cgIterations,
  converged: result.converged,
  ms: result.ms,
  multigrid,
  projection: project ? { betas, iterationsPerBeta } : null,
  history: result.history,
  density: Array.from(result.density),
});

const stlArg = argv.find((a) => a.startsWith("--stl="));
if (stlArg) {
  const path = stlArg.slice("--stl=".length);
  const mesh = extractSurface(result.density, problem.grid, h, 0.5, 0);
  const stats = meshStats(mesh);
  writeFileSync(path, toBinaryStl(mesh));
  const solidVolume = result.density.reduce((a, b) => a + b, 0) * h ** 3;
  console.log(
    `\nSTL ${path}: ${stats.triangleCount} triangles, volume=${stats.volume.toFixed(4)}` +
      ` (field ${solidVolume.toFixed(4)}, ${((stats.volume / solidVolume - 1) * 100).toFixed(2)}%),` +
      ` boundary=${stats.boundaryEdges}, non-manifold=${stats.nonManifoldEdges}`,
  );
}

const output = argv.find((a) => a.startsWith("--out="));
if (output) writeFileSync(output.slice("--out=".length), payload + "\n");
if (asJson) {
  console.log(payload);
} else {
  console.log(
    `\n${nx}x${ny}x${nz}: ${result.history.length} iterations, ` +
      `c=${result.compliance.toFixed(6)}, volume=${result.volume.toFixed(6)}, ` +
      `gray=${gray.toFixed(4)}, CG=${result.cgIterations}, ${result.ms} ms`,
  );
}
