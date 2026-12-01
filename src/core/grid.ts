/** Voxel grid helpers. Elements are indexed x-fastest, then y, then z. */

export interface Grid {
  nx: number;
  ny: number;
  nz: number;
}

export const elementCount = (g: Grid): number => g.nx * g.ny * g.nz;

export function elementIndex(g: Grid, i: number, j: number, k: number): number {
  return i + g.nx * (j + g.ny * k);
}

/** Nodes are on a (nx+1)(ny+1)(nz+1) lattice with the same ordering. */
export function nodeIndex(g: Grid, i: number, j: number, k: number): number {
  return i + (g.nx + 1) * (j + (g.ny + 1) * k);
}

export const nodeCount = (g: Grid): number => (g.nx + 1) * (g.ny + 1) * (g.nz + 1);
