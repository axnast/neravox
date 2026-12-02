/**
 * Isotropic hex8 element, 24 DOFs, two-point Gauss quadrature per axis.
 *
 * Local node order (matching `mesh.ts` and `core/grid.ts`):
 *   (0,0,0), (1,0,0), (1,1,0), (0,1,0), (0,0,1), (1,0,1), (1,1,1), (0,1,1)
 * with DOFs (ux,uy,uz) per node.
 *
 * For a cube of side h, k(h) = h · k(1). That scaling is what the multigrid
 * rediscretisation will rely on in milestone 4, so it has its own gate (G2.5).
 */

import { NU } from "./constants.ts";

const SIGNS = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
] as const;

const GP = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];

/** Row-major 24x24 element matrix for a cube of side `h` and E = 1. */
export function hex8Ke(h = 1, nu = NU): Float64Array {
  const lambda = nu / ((1 + nu) * (1 - 2 * nu));
  const mu = 1 / (2 * (1 + nu));
  const d = new Float64Array(36);
  for (const i of [0, 1, 2]) {
    for (const j of [0, 1, 2]) d[i * 6 + j] = lambda;
    d[i * 6 + i] = lambda + 2 * mu;
    d[(3 + i) * 6 + 3 + i] = mu;
  }

  const ke = new Float64Array(576);
  const detJ = (h * h * h) / 8;
  const scale = 2 / h;

  for (const xi of GP) {
    for (const eta of GP) {
      for (const zeta of GP) {
        const b = new Float64Array(6 * 24);
        for (let a = 0; a < 8; a++) {
          const [sa, ta, ua] = SIGNS[a]!;
          const dxi = (sa * (1 + ta * eta) * (1 + ua * zeta)) / 8;
          const deta = (ta * (1 + sa * xi) * (1 + ua * zeta)) / 8;
          const dzeta = (ua * (1 + sa * xi) * (1 + ta * eta)) / 8;
          const dx = scale * dxi;
          const dy = scale * deta;
          const dz = scale * dzeta;
          const p = 3 * a;
          b[0 * 24 + p] = dx;
          b[1 * 24 + p + 1] = dy;
          b[2 * 24 + p + 2] = dz;
          b[3 * 24 + p] = dy;
          b[3 * 24 + p + 1] = dx;
          b[4 * 24 + p + 1] = dz;
          b[4 * 24 + p + 2] = dy;
          b[5 * 24 + p] = dz;
          b[5 * 24 + p + 2] = dx;
        }
        for (let i = 0; i < 24; i++) {
          for (let j = 0; j < 24; j++) {
            let sum = 0;
            for (let r = 0; r < 6; r++) {
              const br = b[r * 24 + i]!;
              if (br === 0) continue;
              for (let s = 0; s < 6; s++) {
                const ds = d[r * 6 + s]!;
                if (ds === 0) continue;
                sum += br * ds * b[s * 24 + j]!;
              }
            }
            ke[i * 24 + j] = ke[i * 24 + j]! + sum * detJ;
          }
        }
      }
    }
  }
  return ke;
}

export interface SparseKe {
  rows: Int32Array;
  cols: Int32Array;
  values: Float64Array;
}

/** Drops structural zeros below `tol` so the element matvec does less work. */
export function sparseKe(ke: Float64Array, tol = 1e-14): SparseKe {
  const rows: number[] = [];
  const cols: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < 24; i++) {
    for (let j = 0; j < 24; j++) {
      const v = ke[i * 24 + j]!;
      if (Math.abs(v) > tol) {
        rows.push(i);
        cols.push(j);
        values.push(v);
      }
    }
  }
  return {
    rows: Int32Array.from(rows),
    cols: Int32Array.from(cols),
    values: Float64Array.from(values),
  };
}
