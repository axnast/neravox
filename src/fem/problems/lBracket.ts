/**
 * 3D L-bracket: an L-shaped plan (long clamped arm, short loaded arm).
 *
 * Held-out problem H2 in `docs/gates/milestone-6.md`. The L is carved with a
 * passive-void mask on the top-right quadrant in plan. The volume target is
 * 30% of the *material* region, which is 75% of the enclosing block, so the
 * global element-fraction constraint passed to the optimiser is 0.225.
 */

import { E_MIN } from "../../core/constants.ts";
import { buildMesh } from "../../core/mesh.ts";
import { elementIndex, nodeIndex, type Grid } from "../../core/grid.ts";
import { PASSIVE_VOID } from "../../sim/passive.ts";
import type { Problem3D } from "./cantilever.ts";

/** Elements in the top-right plan quadrant (`i >= nx/2`, `j >= ny/2`) are void. */
export function lBracketMask(grid: Grid): Int8Array {
  const { nx, ny, nz } = grid;
  const mask = new Int8Array(nx * ny * nz);
  const iVoid = Math.floor(nx / 2);
  const jVoid = Math.floor(ny / 2);
  for (let k = 0; k < nz; k++) {
    for (let j = jVoid; j < ny; j++) {
      for (let i = iVoid; i < nx; i++) {
        mask[elementIndex(grid, i, j, k)] = PASSIVE_VOID;
      }
    }
  }
  return mask;
}

export function lBracket3D(nx = 32, ny = 32, nz = 16, materialVolfrac = 0.3, h = 1): Problem3D {
  const grid = { nx, ny, nz };
  const mesh = buildMesh(grid);
  const fixed = new Uint8Array(mesh.nDof);
  const loads = new Float64Array(mesh.nDof);

  // Supports: the clamped left end i=0, every j and k.
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, 0, j, k);
      fixed[3 * n] = 1;
      fixed[3 * n + 1] = 1;
      fixed[3 * n + 2] = 1;
    }
  }

  // Load: -z, total 1, on the top face of the short arm's free end (i=nx,
  // j < ny/2). Node j=ny/2 is the material/void boundary and is excluded.
  const jEnd = Math.floor(ny / 2) - 1;
  const perNode = -1 / (jEnd + 1);
  for (let j = 0; j <= jEnd; j++) {
    const n = nodeIndex(grid, nx, j, nz);
    loads[3 * n + 2] = perNode;
  }

  // Volume is registered against the material region. Elements in the passive
  // void are excluded from that region but still counted by the optimiser's
  // global volume constraint.
  const mask = lBracketMask(grid);
  let material = 0;
  for (let e = 0; e < mask.length; e++) if (mask[e] !== PASSIVE_VOID) material++;
  const volfrac = (materialVolfrac * material) / mask.length;

  return {
    name: `l-bracket-${nx}x${ny}x${nz}`,
    mesh,
    grid,
    h,
    volfrac,
    penal: 3,
    rmin: 1.5 / h,
    Emin: E_MIN,
    nu: 0.3,
    fixed,
    loads,
  };
}
