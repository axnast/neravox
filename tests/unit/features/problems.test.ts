import { describe, expect, it } from "vitest";
import { PROBLEMS, problemById, quickGrid } from "../../../src/ui/problems.ts";

describe("problem registry", () => {
  it("lists the five problems with the cantilever first (the e2e gate case)", () => {
    expect(PROBLEMS.map((p) => p.id)).toEqual([
      "cantilever",
      "bridge",
      "l-bracket",
      "torsion-block",
      "mounting-plate",
    ]);
    expect(problemById("nope").id).toBe("cantilever");
  });

  it("gives every problem a registered default grid and a quick grid that fits", () => {
    for (const spec of PROBLEMS) {
      expect(spec.grids.length).toBeGreaterThanOrEqual(2);
      const quick = quickGrid(spec);
      expect(quick.nx * quick.ny * quick.nz).toBeLessThan(4096);
      expect(spec.defaultVolfrac).toBeGreaterThan(0);
      expect(spec.defaultVolfrac).toBeLessThan(1);
      expect(spec.note.length).toBeGreaterThan(10);
    }
  });

  it("builds every problem at its quick grid with the right shape", () => {
    for (const spec of PROBLEMS) {
      const g = quickGrid(spec);
      const problem = spec.build(g.nx, g.ny, g.nz, spec.defaultVolfrac);
      expect(problem.mesh.nElem).toBe(g.nx * g.ny * g.nz);
      expect(problem.mesh.nDof).toBe(3 * (g.nx + 1) * (g.ny + 1) * (g.nz + 1));
      // Every problem must have a support and a load, or the solve is trivial.
      let fixed = 0;
      for (const f of problem.fixed) fixed += f;
      let load = 0;
      for (const l of problem.loads) load += Math.abs(l);
      expect(fixed).toBeGreaterThan(0);
      expect(load).toBeGreaterThan(0);
    }
  });

  it("prescribes the L-bracket's void quadrant through its own mask", () => {
    const spec = problemById("l-bracket");
    const g = quickGrid(spec);
    const mask = spec.mask!(g);
    let empty = 0;
    for (const m of mask) if (m === -1) empty++;
    expect(empty / mask.length).toBeCloseTo(0.25, 10);
    // Its volume target is over the material region, not the whole block.
    expect(spec.volumeNote).toBeTruthy();
  });
});
