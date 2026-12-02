/** 3D solid cantilever: clamped at x=0, uniformly loaded in -z at x=L. */

import { E_MIN } from "../../core/constants.ts";
import { buildMesh, type Mesh3D } from "../../core/mesh.ts";
import { nodeIndex, type Grid } from "../../core/grid.ts";

export interface Problem3D {
  readonly name: string;
  readonly mesh: Mesh3D;
  readonly grid: Grid;
  readonly volfrac: number;
  readonly penal: number;
  /** Element side length; hex8 stiffness scales linearly with h. */
  readonly h: number;
  /** Filter radius in element units; physical radius is 1.5. */
  readonly rmin: number;
  readonly Emin: number;
  readonly nu: number;
  readonly fixed: Uint8Array;
  readonly loads: Float64Array;
}

export function cantilever3D(nx: number, ny: number, nz: number, volfrac = 1, h = 1): Problem3D {
  const grid = { nx, ny, nz };
  const mesh = buildMesh(grid);
  const fixed = new Uint8Array(mesh.nDof);
  const loads = new Float64Array(mesh.nDof);

  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, 0, j, k);
      for (let c = 0; c < 3; c++) fixed[3 * n + c] = 1;
    }
  }

  let faceNodes = 0;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) faceNodes++;
  }
  const perNode = -1 / faceNodes;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      const n = nodeIndex(grid, nx, j, k);
      loads[3 * n + 2] = perNode;
    }
  }

  return {
    name: `cantilever-${nx}x${ny}x${nz}`,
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

/** Mean uz over the loaded face. */
export function tipDeflection(u: Float64Array, grid: Grid): number {
  const { nx, ny, nz } = grid;
  let sum = 0;
  let count = 0;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      sum += u[3 * nodeIndex(grid, nx, j, k) + 2]!;
      count++;
    }
  }
  return sum / count;
}

/** Timoshenko beam with a rectangular cross-section, E=1, nu=0.3. */
export function timoshenkoTip(length: number, width: number, height: number, force = 1): number {
  const nu = 0.3;
  const e = 1;
  const g = e / (2 * (1 + nu));
  const kappa = 5 / 6;
  const area = width * height;
  const inertia = (width * height ** 3) / 12;
  return (
    (force * length ** 3) / (3 * e * inertia) + (force * length) / (kappa * g * area)
  );
}
