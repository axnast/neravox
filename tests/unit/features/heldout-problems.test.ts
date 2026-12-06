import { describe, expect, it } from "vitest";
import { bridge3D } from "../../../src/fem/problems/bridge.ts";
import { lBracket3D, lBracketMask } from "../../../src/fem/problems/lBracket.ts";
import { mountingPlate3D } from "../../../src/fem/problems/mountingPlate.ts";
import { torsionBlock3D, torsionLoadResultants } from "../../../src/fem/problems/torsionBlock.ts";
import { elementIndex, nodeIndex } from "../../../src/core/grid.ts";
import { PASSIVE_VOID } from "../../../src/sim/passive.ts";

function countFixed(fixed: Uint8Array): number {
  let n = 0;
  for (const f of fixed) n += f;
  return n;
}

function sumLoad(loads: Float64Array, component: 0 | 1 | 2): number {
  let s = 0;
  for (let d = component; d < loads.length; d += 3) s += loads[d]!;
  return s;
}

describe("held-out problem construction", () => {
  it("bridge clamps both bottom ends and loads the top mid-span downward", () => {
    const n = [32, 16, 8] as const;
    const p = bridge3D(...n);
    expect(p.name).toBe("bridge-32x16x8");
    expect(p.mesh.nElem).toBe(32 * 16 * 8);
    expect(countFixed(p.fixed)).toBe(2 * (n[1] + 1) * 3);
    expect(sumLoad(p.loads, 2)).toBeCloseTo(-1, 12);
    expect(sumLoad(p.loads, 0)).toBe(0);
    expect(sumLoad(p.loads, 1)).toBe(0);
    // every loaded node sits on the top deck and inside the mid-span
    for (let k = 0; k <= n[2]; k++) {
      for (let j = 0; j <= n[1]; j++) {
        for (let i = 0; i <= n[0]; i++) {
          const f = p.loads[3 * nodeIndex(p.grid, i, j, k) + 2]!;
          if (f === 0) continue;
          expect(k).toBe(n[2]);
          expect(i).toBeGreaterThanOrEqual(8);
          expect(i).toBeLessThanOrEqual(24);
        }
      }
    }
  });

  it("L-bracket carves the top-right quadrant and constrains volume on material", () => {
    const p = lBracket3D();
    const mask = lBracketMask(p.grid);
    let voids = 0;
    for (const m of mask) if (m === PASSIVE_VOID) voids++;
    expect(voids).toBe(16 * 16 * 16);
    const material = mask.length - voids;
    expect(p.volfrac).toBeCloseTo((0.3 * material) / mask.length, 12);
    // the global target is 30% of the L, i.e. 22.5% of the block
    expect(p.volfrac).toBeCloseTo(0.225, 12);
    expect(sumLoad(p.loads, 2)).toBeCloseTo(-1, 12);
    // every loaded node is on the short arm and next to material, not void
    for (let j = 0; j <= 15; j++) {
      const n = nodeIndex(p.grid, p.grid.nx, j, p.grid.nz);
      expect(p.loads[3 * n + 2]).toBeLessThan(0);
      expect(mask[elementIndex(p.grid, p.grid.nx - 1, j, p.grid.nz - 1)]).toBe(0);
    }
    for (let j = 16; j <= p.grid.ny; j++) {
      const n = nodeIndex(p.grid, p.grid.nx, j, p.grid.nz);
      expect(p.loads[3 * n + 2]).toBe(0);
    }
  });

  it("torsion block applies zero net force and unit torque about x", () => {
    const p = torsionBlock3D();
    expect(countFixed(p.fixed)).toBe((p.grid.ny + 1) * (p.grid.nz + 1) * 3);
    const { forceY, torqueX } = torsionLoadResultants(p.loads, p.grid, p.h);
    expect(forceY).toBeCloseTo(0, 12);
    expect(torqueX).toBeCloseTo(1, 12);
    // pure torsion: no z or x load anywhere
    expect(sumLoad(p.loads, 2)).toBe(0);
    expect(sumLoad(p.loads, 0)).toBe(0);
  });

  it("rejects an odd torsion grid instead of breaking the torque split", () => {
    expect(() => torsionBlock3D(16, 8, 9)).toThrow(/even nz/);
  });

  it("mounting plate clamps four disjoint corner patches and loads the centre", () => {
    const p = mountingPlate3D();
    expect(countFixed(p.fixed)).toBe(4 * 9 * 3);
    expect(sumLoad(p.loads, 2)).toBeCloseTo(-1, 12);
    let loaded = 0;
    for (let d = 2; d < p.loads.length; d += 3) if (p.loads[d] !== 0) loaded++;
    expect(loaded).toBe(9);
  });
});
