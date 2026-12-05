/**
 * 3D bridge: a deck supported at both ends, loaded downward over the mid-span.
 *
 * Held-out problem H1 in `docs/gates/milestone-6.md`. The design domain is the
 * full rectangular block; no passive region is used.
 */

import { E_MIN } from "../../core/constants.ts";
import { buildMesh } from "../../core/mesh.ts";
import { nodeIndex } from "../../core/grid.ts";
import type { Problem3D } from "./cantilever.ts";

export function bridge3D(nx = 32, ny = 16, nz = 8, volfrac = 0.3, h = 1): Problem3D {
  const grid = { nx, ny, nz };
  const mesh = buildMesh(grid);
  const fixed = new Uint8Array(mesh.nDof);
  const loads = new Float64Array(mesh.nDof);

  // Supports: the bottom face (k=0) at both ends i=0 and i=nx, every j.
  const pin = (i: number, j: number, k: number): void => {
    const n = nodeIndex(grid, i, j, k);
    fixed[3 * n] = 1;
    fixed[3 * n + 1] = 1;
    fixed[3 * n + 2] = 1;
  };
  for (let j = 0; j <= ny; j++) {
    pin(0, j, 0);
    pin(nx, j, 0);
  }

  // Load: -z, total 1, over the top deck (k=nz), mid-span nx/4 <= i <= 3nx/4.
  const i0 = Math.ceil(nx / 4);
  const i1 = Math.floor((3 * nx) / 4);
  const perNode = -1 / ((i1 - i0 + 1) * (ny + 1));
  for (let i = i0; i <= i1; i++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, i, j, nz);
      loads[3 * n + 2] = perNode;
    }
  }

  return {
    name: `bridge-${nx}x${ny}x${nz}`,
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
