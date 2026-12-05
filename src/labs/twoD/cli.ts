/** Dev CLI for the 2D reference. Not bundled into the web app. */

import { asciiDensity, run2d } from "./run2d.ts";
import { cantilever, mbb, type Problem2D } from "./mesh2d.ts";
import type { IterationRecord } from "../../sim/history.ts";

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
const has = (flag: string): boolean => argv.includes(`--${flag}`);

function selectProblem(name: string): Problem2D {
  switch (name) {
    case "mbb":
      return mbb({ ft: 2 });
    case "mbb-ft1":
      return mbb({ ft: 1 });
    case "cantilever":
      return cantilever();
    default:
      throw new Error(`unknown problem ${name}; use mbb, mbb-ft1 or cantilever`);
  }
}

const problem = selectProblem(option("problem", "mbb"));
const maxIterations = Number(option("iterations", "400"));
const reverse = option("order", "forward") === "reverse";
const showPlot = has("plot");
const asJson = has("json");

const print = (record: IterationRecord): void => {
  if (asJson) return;
  console.log(
    ` It.:${String(record.iteration).padStart(5)}` +
      ` Obj.:${record.compliance.toFixed(4).padStart(11)}` +
      ` Vol.:${record.volume.toFixed(3).padStart(7)}` +
      ` ch.:${record.change.toFixed(3).padStart(7)}`,
  );
};

const result = run2d(problem, { maxIterations, reverse, onIteration: print });

if (asJson) {
  console.log(
    JSON.stringify({
      problem: result.problem,
      iterations: result.iterations,
      converged: result.converged,
      series: result.series,
      finalDensity: Array.from(result.density),
    }),
  );
} else {
  console.log(
    `\n${result.problem}: ${result.iterations} iterations, ` +
      `c=${result.series.at(-1)?.compliance.toFixed(6)}, ` +
      `volume=${result.series.at(-1)?.volume.toFixed(6)}, ` +
      `converged=${result.converged}`,
  );
  if (showPlot) console.log(`\n${asciiDensity(result.density, problem.nelx, problem.nely)}`);
}
