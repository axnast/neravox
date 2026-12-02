import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cantilever3D } from "../../src/fem/problems/cantilever.ts";
import { optimize3d } from "../../src/fem/simp3d.ts";

const golden = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "tests", "golden", "cantilever-3d.json"), "utf8"),
) as {
  grid: number[];
  compliance: number;
  volume: number;
  history: Array<{ iteration: number; compliance: number; volume: number; change: number }>;
  density: number[];
};

const [nx, ny, nz] = golden.grid;

describe("3D golden trajectory", () => {
  it("reproduces the frozen 16x8x8 cantilever run", () => {
    const result = optimize3d(cantilever3D(nx!, ny!, nz!, 0.3), { maxIterations: 20 });
    expect(result.history.length).toBe(golden.history.length);
    expect(Math.abs(result.compliance / golden.compliance - 1)).toBeLessThan(1e-10);
    expect(Math.abs(result.volume - golden.volume)).toBeLessThan(1e-12);
    let maxDelta = 0;
    for (let i = 0; i < result.density.length; i++) {
      maxDelta = Math.max(maxDelta, Math.abs(result.density[i]! - golden.density[i]!));
    }
    expect(maxDelta).toBeLessThan(1e-12);
  }, 30_000);

  it("is deterministic", () => {
    const a = optimize3d(cantilever3D(nx!, ny!, nz!, 0.3), { maxIterations: 5 });
    const b = optimize3d(cantilever3D(nx!, ny!, nz!, 0.3), { maxIterations: 5 });
    expect(JSON.stringify(a.history)).toBe(JSON.stringify(b.history));
    expect(Array.from(a.density)).toEqual(Array.from(b.density));
  }, 30_000);
});
