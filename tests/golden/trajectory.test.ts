import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cantilever, mbb } from "../../src/labs/twoD/mesh2d.ts";
import { run2d } from "../../src/labs/twoD/run2d.ts";

interface Golden {
  problem: string;
  iterations: number;
  series: Array<{
    iteration: number;
    compliance: number;
    volume: number;
    change: number;
  }>;
  snapshots: Record<string, string>;
}

const GOLDEN_DIR = path.resolve(process.cwd(), "tests", "golden");

/** Set from the chaos probe measured before the first full run (G1.1 / T3). */
const T3_TOLERANCE = 1e-9;

function load(name: string): Golden {
  return JSON.parse(readFileSync(path.join(GOLDEN_DIR, `${name}.json`), "utf8")) as Golden;
}

function decodeF64(base64: string): Float64Array {
  const buffer = Buffer.from(base64, "base64");
  return new Float64Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 8);
}

function rel(a: number, b: number): number {
  return Math.abs(a - b) / Math.abs(b);
}

function checkTrajectory(name: string, problem: ReturnType<typeof mbb>): void {
  const golden = load(name);
  const actual = run2d(problem, { maxIterations: 500 });
  expect(actual.iterations).toBe(golden.iterations);

  let t1 = 0;
  let t2 = 0;
  let t3 = 0;
  for (let i = 0; i < golden.series.length; i++) {
    const ref = golden.series[i]!;
    const got = actual.series[i]!;
    const error = rel(got.compliance, ref.compliance);
    expect(rel(got.volume, ref.volume)).toBeLessThan(1e-8);
    expect(Math.abs(got.change - ref.change)).toBeLessThan(1e-8);
    if (i === 0) t1 = error;
    else if (i < 20) t2 = Math.max(t2, error);
    else t3 = Math.max(t3, error);
  }

  expect(t1, `${name} T1: ${t1}`).toBeLessThan(1e-11);
  expect(t2, `${name} T2: ${t2}`).toBeLessThan(1e-10);
  expect(t3, `${name} T3: ${t3}`).toBeLessThan(T3_TOLERANCE);

  // T4: the final design must agree structurally, not just numerically.
  const referenceDensity = decodeF64(golden.snapshots["final"]!);
  let disagree = 0;
  let maxDelta = 0;
  for (let i = 0; i < actual.density.length; i++) {
    const a = actual.density[i]!;
    const b = referenceDensity[i]!;
    if ((a > 0.5) !== (b > 0.5)) disagree++;
    maxDelta = Math.max(maxDelta, Math.abs(a - b));
  }
  expect(disagree / actual.density.length, `${name} T4 disagreement`).toBeLessThan(0.005);
  expect(maxDelta, `${name} T4 max delta`).toBeLessThan(1e-3);
}

describe("2D golden trajectories (G1.1)", () => {
  it("matches MBB ft=2 (external anchor)", () => {
    checkTrajectory("mbb-ft2", mbb({ ft: 2 }));
  }, 30_000);

  it("matches MBB ft=1 (second golden)", () => {
    checkTrajectory("mbb-ft1", mbb({ ft: 1 }));
  }, 30_000);

  it("matches the cantilever (internal consistency)", () => {
    checkTrajectory("cantilever-ft2", cantilever());
  }, 30_000);
});

describe("determinism (G1.6)", () => {
  it("two runs produce byte-identical trajectories", () => {
    const a = run2d(mbb({ ft: 2 }), { maxIterations: 30 });
    const b = run2d(mbb({ ft: 2 }), { maxIterations: 30 });
    expect(JSON.stringify(a.series)).toBe(JSON.stringify(b.series));
    expect(Array.from(a.density)).toEqual(Array.from(b.density));
  }, 30_000);
});
