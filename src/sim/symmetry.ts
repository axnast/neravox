/**
 * Symmetry planes, enforced on the design variables before filtering.
 *
 * Enforcing symmetry on the design variable (not on the physical field and not
 * as a solver constraint) keeps the solve unchanged and makes the filter output
 * symmetric too, because the filter stencil is symmetric on a symmetric grid.
 * Element order is e = i + nx·(j + ny·k).
 */

import type { Grid } from "../core/grid.ts";

export type Axis = 0 | 1 | 2;

/** Averages each element with its mirror image across the given axes. */
export function applySymmetry(x: Float64Array, grid: Grid, axes: readonly Axis[]): void {
  const { nx, ny, nz } = grid;
  if (x.length !== nx * ny * nz) throw new Error("symmetry field and grid size differ");
  for (const axis of axes) {
    const count = axis === 0 ? nx : axis === 1 ? ny : nz;
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const index = axis === 0 ? i : axis === 1 ? j : k;
          const mirrorIndex = count - 1 - index;
          if (mirrorIndex <= index) continue;
          const a = i + nx * (j + ny * k);
          const b =
            axis === 0
              ? mirrorIndex + nx * (j + ny * k)
              : axis === 1
                ? i + nx * (mirrorIndex + ny * k)
                : i + nx * (j + ny * mirrorIndex);
          const mean = 0.5 * (x[a]! + x[b]!);
          x[a] = mean;
          x[b] = mean;
        }
      }
    }
  }
}

/** Largest |x[e] − x[mirror]| over the given axes; 0 for a symmetric field. */
export function symmetryError(x: Float64Array, grid: Grid, axes: readonly Axis[]): number {
  const { nx, ny, nz } = grid;
  let worst = 0;
  for (const axis of axes) {
    const count = axis === 0 ? nx : axis === 1 ? ny : nz;
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const index = axis === 0 ? i : axis === 1 ? j : k;
          const mirrorIndex = count - 1 - index;
          if (mirrorIndex <= index) continue;
          const a = i + nx * (j + ny * k);
          const b =
            axis === 0
              ? mirrorIndex + nx * (j + ny * k)
              : axis === 1
                ? i + nx * (mirrorIndex + ny * k)
                : i + nx * (j + ny * mirrorIndex);
          worst = Math.max(worst, Math.abs(x[a]! - x[b]!));
        }
      }
    }
  }
  return worst;
}
