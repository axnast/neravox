/** CPU cone density filter for a 3D voxel grid.

 * Implements the same `DensityFilter` interface as the 2D sparse filter, so
 * `oc.ts` is shared. A million-element GPU version will use a stencil kernel
 * instead of storing CSR entries; this one is exact and used for M2/M4 checks.
 */

import type { DensityFilter } from "../sim/filter.ts";
import { elementIndex, type Grid } from "../core/grid.ts";

export class StencilFilter3D implements DensityFilter {
  readonly n: number;
  readonly rowSums: Float64Array;
  private readonly rowPtr: Int32Array;
  private readonly colIdx: Int32Array;
  private readonly values: Float64Array;
  private readonly reverse: boolean;
  private readonly grid: Grid;

  constructor(grid: Grid, rmin: number, reverse = false) {
    this.grid = grid;
    const { nx, ny, nz } = grid;
    this.n = nx * ny * nz;
    const c = Math.ceil(rmin) - 1;
    const rows: number[][] = Array.from({ length: this.n }, () => []);
    const weights: number[][] = Array.from({ length: this.n }, () => []);

    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const e = elementIndex(grid, i, j, k);
          for (
            let kk = Math.max(0, k - c);
            kk <= Math.min(nz - 1, k + c);
            kk++
          ) {
            for (let jj = Math.max(0, j - c); jj <= Math.min(ny - 1, j + c); jj++) {
              for (let ii = Math.max(0, i - c); ii <= Math.min(nx - 1, i + c); ii++) {
                const d = Math.sqrt((i - ii) ** 2 + (j - jj) ** 2 + (k - kk) ** 2);
                const w = Math.max(0, rmin - d);
                if (w <= 0) continue;
                rows[e]!.push(elementIndex(grid, ii, jj, kk));
                weights[e]!.push(w);
              }
            }
          }
        }
      }
    }

    this.rowPtr = new Int32Array(this.n + 1);
    for (let i = 0; i < this.n; i++) this.rowPtr[i + 1] = this.rowPtr[i]! + rows[i]!.length;
    this.colIdx = new Int32Array(this.rowPtr[this.n]!);
    this.values = new Float64Array(this.rowPtr[this.n]!);
    this.rowSums = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      this.colIdx.set(rows[i]!, this.rowPtr[i]!);
      this.values.set(weights[i]!, this.rowPtr[i]!);
      let s = 0;
      for (const w of weights[i]!) s += w;
      this.rowSums[i] = s;
    }
    this.reverse = reverse;
  }

  private accumulate(row: number, weight: (j: number) => number): number {
    const start = this.rowPtr[row]!;
    const end = this.rowPtr[row + 1]!;
    let sum = 0;
    if (this.reverse) {
      for (let p = end - 1; p >= start; p--) sum += this.values[p]! * weight(this.colIdx[p]!);
    } else {
      for (let p = start; p < end; p++) sum += this.values[p]! * weight(this.colIdx[p]!);
    }
    return sum;
  }

  forward(x: Float64Array): Float64Array {
    const out = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = this.accumulate(i, (j) => x[j]!) / this.rowSums[i]!;
    return out;
  }

  sensitivity(dc: Float64Array, x: Float64Array, ft: 1 | 2): Float64Array {
    const out = new Float64Array(this.n);
    if (ft === 1) {
      const scaled = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) scaled[i] = x[i]! * dc[i]!;
      for (let i = 0; i < this.n; i++) {
        out[i] = this.accumulate(i, (j) => scaled[j]!) / this.rowSums[i]! / Math.max(1e-3, x[i]!);
      }
    } else {
      const scaled = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) scaled[i] = dc[i]! / this.rowSums[i]!;
      for (let i = 0; i < this.n; i++) out[i] = this.accumulate(i, (j) => scaled[j]!);
    }
    return out;
  }

  volumeSensitivity(ft: 1 | 2): Float64Array {
    const out = new Float64Array(this.n);
    if (ft === 1) {
      out.fill(1);
      return out;
    }
    for (let i = 0; i < this.n; i++) out[i] = this.accumulate(i, (j) => 1 / this.rowSums[j]!);
    return out;
  }
}
