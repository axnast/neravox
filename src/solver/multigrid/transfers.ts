/** Trilinear prolongation and row-normalised full-weighting restriction. */

import { nodeIndex, type Grid } from "../../core/grid.ts";

type Pair = { node: number; weight: number };

/** For one fine axis index, the (up to two) coarse indices and weights. */
function axis(i: number, n: number): Array<[number, number]> {
  const c0 = Math.floor(i / 2);
  if (i % 2 === 0) return [[c0, 1]];
  const c1 = Math.min(c0 + 1, Math.ceil(n / 2));
  if (c1 === c0) return [[c0, 1]];
  return [
    [c0, 0.5],
    [c1, 0.5],
  ];
}

export interface Transfer {
  prolong(coarse: Float64Array, fine: Float64Array): void;
  restrict(fine: Float64Array, coarse: Float64Array): void;
  readonly coarseDof: number;
  readonly fineDof: number;
}

export function buildTransfer(fine: Grid, coarse: Grid): Transfer {
  const fineNodes = (fine.nx + 1) * (fine.ny + 1) * (fine.nz + 1);
  const coarseNodes = (coarse.nx + 1) * (coarse.ny + 1) * (coarse.nz + 1);
  const map: Pair[][] = Array.from({ length: fineNodes }, () => []);
  const rowSum = new Float64Array(coarseNodes);

  for (let k = 0; k <= fine.nz; k++) {
    const z = axis(k, fine.nz);
    for (let j = 0; j <= fine.ny; j++) {
      const y = axis(j, fine.ny);
      for (let i = 0; i <= fine.nx; i++) {
        const x = axis(i, fine.nx);
        const fn = nodeIndex(fine, i, j, k);
        for (const [ci, wi] of x) {
          for (const [cj, wj] of y) {
            for (const [ck, wk] of z) {
              const cn = nodeIndex(coarse, ci, cj, ck);
              const weight = wi * wj * wk;
              map[fn]!.push({ node: cn, weight });
              rowSum[cn] = rowSum[cn]! + weight;
            }
          }
        }
      }
    }
  }

  return {
    fineDof: 3 * fineNodes,
    coarseDof: 3 * coarseNodes,
    prolong(c, f): void {
      f.fill(0);
      for (let n = 0; n < fineNodes; n++) {
        for (const { node, weight } of map[n]!) {
          for (let d = 0; d < 3; d++) {
            f[3 * n + d] = f[3 * n + d]! + weight * c[3 * node + d]!;
          }
        }
      }
    },
    restrict(f, c): void {
      c.fill(0);
      const acc = new Float64Array(coarseNodes * 3);
      for (let n = 0; n < fineNodes; n++) {
        for (const { node, weight } of map[n]!) {
          for (let d = 0; d < 3; d++)
            acc[3 * node + d] = acc[3 * node + d]! + weight * f[3 * n + d]!;
        }
      }
      // R = Pᵀ/8 (full weighting in 3D). A constant scaling keeps R symmetric
      // with P; row normalisation would break the Galerkin relation.
      for (let i = 0; i < c.length; i++) c[i] = acc[i]! / 8;
    },
  };
}
