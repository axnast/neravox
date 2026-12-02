/** 3D mesh helpers built on the existing voxel grid ordering. */

import { elementIndex, nodeIndex, type Grid } from "./grid.ts";

export interface Mesh3D extends Grid {
  /** 24 global DOFs per element, local order as in `hex8.ts`. */
  readonly edof: Int32Array;
  readonly nElem: number;
  readonly nNode: number;
  readonly nDof: number;
}

const LOCAL = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
] as const;

export function buildMesh(g: Grid): Mesh3D {
  const nElem = g.nx * g.ny * g.nz;
  const nNode = (g.nx + 1) * (g.ny + 1) * (g.nz + 1);
  const edof = new Int32Array(nElem * 24);

  for (let k = 0; k < g.nz; k++) {
    for (let j = 0; j < g.ny; j++) {
      for (let i = 0; i < g.nx; i++) {
        const e = elementIndex(g, i, j, k);
        for (let a = 0; a < 8; a++) {
          const [di, dj, dk] = LOCAL[a]!;
          const n = nodeIndex(g, i + di, j + dj, k + dk);
          for (let c = 0; c < 3; c++) edof[e * 24 + a * 3 + c] = 3 * n + c;
        }
      }
    }
  }

  return { ...g, edof, nElem, nNode, nDof: 3 * nNode };
}

/** Nodal coordinates in units of h, for rigid-body mode tests. */
export function nodeCoordinates(g: Grid): Float64Array {
  const nNode = (g.nx + 1) * (g.ny + 1) * (g.nz + 1);
  const out = new Float64Array(3 * nNode);
  for (let k = 0; k <= g.nz; k++) {
    for (let j = 0; j <= g.ny; j++) {
      for (let i = 0; i <= g.nx; i++) {
        const n = nodeIndex(g, i, j, k);
        out[3 * n] = i;
        out[3 * n + 1] = j;
        out[3 * n + 2] = k;
      }
    }
  }
  return out;
}
