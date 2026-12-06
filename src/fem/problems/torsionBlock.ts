/**
 * 3D torsion block: clamped at i=0, loaded in pure torsion about the x axis.
 *
 * Held-out problem H3 in `docs/gates/milestone-6.md`. The load is two equal and
 * opposite y-forces on the free end (i=nx): +y on the lower half, -y on the
 * upper half. The middle node row k=nz/2 is left unloaded when nz is even, so
 * the two halves have the same number of nodes, the net y-force is exactly
 * zero, and the net torque about x is exactly 1.
 */

import { E_MIN } from "../../core/constants.ts";
import { buildMesh } from "../../core/mesh.ts";
import { nodeIndex } from "../../core/grid.ts";
import type { Problem3D } from "./cantilever.ts";

export function torsionBlock3D(nx = 32, ny = 16, nz = 16, volfrac = 0.3, h = 1): Problem3D {
  // zc = nz/2 must be a node row so the lower and upper halves have the same
  // number of nodes: otherwise the net y-force is not zero and the torque is
  // not exactly 1.
  if (nz % 2 !== 0) {
    throw new Error(`torsionBlock3D needs an even nz (a mid row of nodes), got ${nz}`);
  }
  const grid = { nx, ny, nz };
  const mesh = buildMesh(grid);
  const fixed = new Uint8Array(mesh.nDof);
  const loads = new Float64Array(mesh.nDof);

  // Supports: the clamped end i=0, every j and k.
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, 0, j, k);
      fixed[3 * n] = 1;
      fixed[3 * n + 1] = 1;
      fixed[3 * n + 2] = 1;
    }
  }

  // Torque about x through the section centre zc. Lower rows get +y, upper rows
  // get -y; the sign convention gives the same sign of T_x on both halves.
  const zc = nz / 2;
  let weight = 0;
  const rows: Array<{ k: number; sign: number; arm: number }> = [];
  for (let k = 0; k <= nz; k++) {
    if (k === zc) continue;
    const arm = Math.abs(k - zc);
    rows.push({ k, sign: k < zc ? 1 : -1, arm });
    weight += arm;
  }
  if (2 * weight === 0) throw new Error("torsion block has no torque arm");
  // T_x = h * weight * (ny+1) * f = 1  =>  f = 1 / (h * weight * (ny+1)).
  const f = 1 / (h * weight * (ny + 1));
  for (const row of rows) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, nx, j, row.k);
      loads[3 * n + 1] = row.sign * f;
    }
  }

  return {
    name: `torsion-block-${nx}x${ny}x${nz}`,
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

/** Net y-force and net torque about x of the applied load vector. */
export function torsionLoadResultants(
  loads: Float64Array,
  grid: { nx: number; ny: number; nz: number },
  h = 1,
): { forceY: number; torqueX: number } {
  const { nx, ny, nz } = grid;
  const zc = nz / 2;
  let forceY = 0;
  let torqueX = 0;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, nx, j, k);
      const fy = loads[3 * n + 1]!;
      forceY += fy;
      torqueX -= (k - zc) * h * fy;
    }
  }
  return { forceY, torqueX };
}
