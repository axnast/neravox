/** Optimality-criteria update with the reference's log-λ bisection. */

import { BISECTION_REL_TOL, MAX_BISECTIONS, MOVE_LIMIT } from "../core/constants.ts";
import type { DensityFilter } from "./filter.ts";

export interface OcOptions {
  /** Reverse the volume sum for the chaos probe. */
  reverse?: boolean;
}

export interface OcResult {
  x: Float64Array;
  xPhys: Float64Array;
  lambda: number;
  bisections: number;
  change: number;
}

export function ocUpdate(
  x: Float64Array,
  dc: Float64Array,
  dv: Float64Array,
  filter: DensityFilter,
  ft: 1 | 2,
  volfrac: number,
  opts: OcOptions = {},
): OcResult {
  const n = x.length;
  const target = volfrac * n;
  let l1 = 0;
  let l2 = 1e9;
  let lmid = 0;
  let xnew: Float64Array = new Float64Array(n);
  let xPhysNew: Float64Array = new Float64Array(n);
  let bisections = 0;

  while (bisections < MAX_BISECTIONS && (l2 - l1) / (l1 + l2) > BISECTION_REL_TOL) {
    lmid = 0.5 * (l2 + l1);
    for (let e = 0; e < n; e++) {
      const ratio = x[e]! * Math.sqrt(-dc[e]! / dv[e]! / lmid);
      xnew[e] = Math.max(0, Math.max(x[e]! - MOVE_LIMIT, Math.min(1, Math.min(x[e]! + MOVE_LIMIT, ratio))));
    }
    xPhysNew = ft === 1 ? xnew.slice() : filter.forward(xnew);

    let sum = 0;
    if (opts.reverse) {
      for (let e = n - 1; e >= 0; e--) sum += xPhysNew[e]!;
    } else {
      for (let e = 0; e < n; e++) sum += xPhysNew[e]!;
    }
    if (sum > target) l1 = lmid;
    else l2 = lmid;
    bisections++;
  }

  let change = 0;
  for (let e = 0; e < n; e++) change = Math.max(change, Math.abs(xnew[e]! - x[e]!));

  return { x: xnew, xPhys: xPhysNew, lambda: lmid, bisections, change };
}
