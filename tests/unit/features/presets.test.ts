import { describe, expect, it } from "vitest";
import { elementIndex, type Grid } from "../../../src/core/grid.ts";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { optimize3d } from "../../../src/fem/simp3d.ts";
import {
  PASSIVE_PRESETS,
  passivePreset,
  presetFractions,
  type PassivePresetId,
} from "../../../src/sim/presets.ts";
import {
  checkPassiveVolume,
  PASSIVE_SOLID,
  PASSIVE_VOID,
  passiveCounts,
} from "../../../src/sim/passive.ts";

const grid: Grid = { nx: 32, ny: 16, nz: 16 };

describe("passive presets", () => {
  it("offers none as the default and every preset has a label and description", () => {
    expect(PASSIVE_PRESETS[0]!.id).toBe("none");
    for (const preset of PASSIVE_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
    }
  });

  it("returns undefined for none so the passive path is skipped", () => {
    expect(passivePreset("none", grid)).toBeUndefined();
    expect(presetFractions(undefined)).toEqual({ solid: 0, void: 0 });
  });

  it("forces the whole x = 0 layer solid for clamp", () => {
    const mask = passivePreset("clamp", grid)!;
    expect(mask.length).toBe(grid.nx * grid.ny * grid.nz);
    for (let k = 0; k < grid.nz; k++) {
      for (let j = 0; j < grid.ny; j++) {
        expect(mask[elementIndex(grid, 0, j, k)]).toBe(PASSIVE_SOLID);
      }
    }
    // The fraction is exactly one layer of nx.
    expect(presetFractions(mask).solid).toBeCloseTo(1 / grid.nx, 12);
    expect(presetFractions(mask).void).toBe(0);
    expect(passiveCounts(mask).free).toBe(mask.length - grid.ny * grid.nz);
  });

  it("also forces the z = 0 layer solid for clamp-base", () => {
    const mask = passivePreset("clamp-base", grid)!;
    for (let i = 0; i < grid.nx; i++) {
      for (let j = 0; j < grid.ny; j++) {
        expect(mask[elementIndex(grid, i, j, 0)]).toBe(PASSIVE_SOLID);
      }
    }
    // One layer in x plus one in z, minus the shared edge counted once.
    const expected = (grid.ny * grid.nz + grid.nx * grid.ny - grid.ny) / mask.length;
    expect(presetFractions(mask).solid).toBeCloseTo(expected, 12);
  });

  it("forces the x = L layer void for clamp-tip-void", () => {
    const mask = passivePreset("clamp-tip-void", grid)!;
    for (let k = 0; k < grid.nz; k++) {
      for (let j = 0; j < grid.ny; j++) {
        expect(mask[elementIndex(grid, grid.nx - 1, j, k)]).toBe(PASSIVE_VOID);
      }
    }
    expect(presetFractions(mask).solid).toBeCloseTo(1 / grid.nx, 12);
    expect(presetFractions(mask).void).toBeCloseTo(1 / grid.nx, 12);
  });

  it("is feasible at the default 30% volume target and infeasible below its solid fraction", () => {
    const clamp = passivePreset("clamp", grid)!;
    expect(() => checkPassiveVolume(clamp, 0.3)).not.toThrow();
    // 1/32 = 3.125% solid; a 2% target cannot be met.
    expect(() => checkPassiveVolume(clamp, 0.02)).toThrow(/exceeds volume target/);
  });

  it("is infeasible for clamp-base at a volume target below its solid fraction", () => {
    const mask = passivePreset("clamp-base", grid)!;
    const { solid } = presetFractions(mask);
    expect(solid).toBeCloseTo(752 / 8192, 12);
    expect(() => checkPassiveVolume(mask, 0.09)).toThrow(/exceeds volume target/);
    expect(() => checkPassiveVolume(mask, 0.1)).not.toThrow();
  });

  it("never produces a preset outside the four ids", () => {
    const ids: PassivePresetId[] = ["none", "clamp", "clamp-base", "clamp-tip-void"];
    expect(PASSIVE_PRESETS.map((p) => p.id)).toEqual(ids);
  });

  it("keeps the clamp layer solid through a real optimization", () => {
    const small: Grid = { nx: 8, ny: 4, nz: 4 };
    const problem = cantilever3D(small.nx, small.ny, small.nz, 0.4);
    const mask = passivePreset("clamp", small)!;
    const result = optimize3d(problem, { maxIterations: 3, passive: mask });
    let solid = 0;
    let forced = 0;
    for (let k = 0; k < small.nz; k++) {
      for (let j = 0; j < small.ny; j++) {
        const e = elementIndex(small, 0, j, k);
        forced++;
        if (result.density[e] === 1) solid++;
      }
    }
    expect(solid).toBe(forced);
    // The passive volume is inside the target, so the run stays feasible.
    expect(() => checkPassiveVolume(mask, 0.4)).not.toThrow();
  });
});
