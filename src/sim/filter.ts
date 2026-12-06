/**
 * Density filter interface, shared by the 2D reference (`SparseFilter`) and the
 * 3D solver (`StencilFilter3D`), so `oc.ts` is common to both.
 *
 * The sparse implementation here is exact and is what milestone 1 uses. It is
 * deliberately hidden behind an interface: a million-element 3D grid cannot
 * afford CSR, so milestone 2 adds a stencil implementation and milestone 3 a
 * WGSL kernel with the same three methods.
 *
 * The reference's `H` is a cone-weight matrix with neighbourhoods clamped to
 * the domain (not zero-padded), so boundary elements have smaller row sums.
 */

export interface DensityFilter {
  readonly n: number;
  /** xPhys = H x / Hs */
  forward(x: Float64Array): Float64Array;
  /** ft=1: H(x.*dc)./Hs./max(1e-3,x); ft=2: H(dc./Hs) */
  sensitivity(dc: Float64Array, x: Float64Array, ft: 1 | 2): Float64Array;
  /** ft=1: ones; ft=2: H(1./Hs) */
  volumeSensitivity(ft: 1 | 2): Float64Array;
  /** Row sums of H, used by the OC volume check. */
  readonly rowSums: Float64Array;
}

interface CSR {
  rowPtr: Int32Array;
  colIdx: Int32Array;
  value: Float64Array;
}

export class SparseFilter implements DensityFilter {
  readonly n: number;
  readonly rowSums: Float64Array;
  private readonly csr: CSR;
  private readonly reverse: boolean;

  constructor(csr: CSR, rowSums: Float64Array, reverse = false) {
    this.csr = csr;
    this.rowSums = rowSums;
    this.n = rowSums.length;
    this.reverse = reverse;
  }

  private accumulate(row: number, weight: (j: number) => number): number {
    const start = this.csr.rowPtr[row]!;
    const end = this.csr.rowPtr[row + 1]!;
    let sum = 0;
    if (this.reverse) {
      for (let k = end - 1; k >= start; k--) {
        sum += this.csr.value[k]! * weight(this.csr.colIdx[k]!);
      }
    } else {
      for (let k = start; k < end; k++) {
        sum += this.csr.value[k]! * weight(this.csr.colIdx[k]!);
      }
    }
    return sum;
  }

  forward(x: Float64Array): Float64Array {
    const out = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      out[i] = this.accumulate(i, (j) => x[j]!) / this.rowSums[i]!;
    }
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
    const scaled = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) scaled[i] = 1 / this.rowSums[i]!;
    for (let i = 0; i < this.n; i++) out[i] = this.accumulate(i, (j) => scaled[j]!);
    return out;
  }
}

/**
 * Cone filter on an nelx x nely grid, element order e = (i-1)*nely + (j-1).
 * `reverse` flips accumulation order for the chaos probe in gate G1.1.
 */
export function buildConeFilter2D(
  nelx: number,
  nely: number,
  rmin: number,
  reverse = false,
): SparseFilter {
  const n = nelx * nely;
  const c = Math.ceil(rmin) - 1;
  const rows: number[][] = Array.from({ length: n }, () => []);
  const cols: number[][] = Array.from({ length: n }, () => []);

  for (let i1 = 1; i1 <= nelx; i1++) {
    for (let j1 = 1; j1 <= nely; j1++) {
      const e1 = (i1 - 1) * nely + j1 - 1;
      for (let i2 = Math.max(i1 - c, 1); i2 <= Math.min(i1 + c, nelx); i2++) {
        for (let j2 = Math.max(j1 - c, 1); j2 <= Math.min(j1 + c, nely); j2++) {
          const dx = i1 - i2;
          const dy = j1 - j2;
          const w = Math.max(0, rmin - Math.sqrt(dx * dx + dy * dy));
          if (w <= 0) continue;
          const e2 = (i2 - 1) * nely + j2 - 1;
          rows[e1]!.push(e2);
          cols[e1]!.push(w);
        }
      }
    }
  }

  const rowPtr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) rowPtr[i + 1] = rowPtr[i]! + rows[i]!.length;
  const colIdx = new Int32Array(rowPtr[n]!);
  const value = new Float64Array(rowPtr[n]!);
  for (let i = 0; i < n; i++) {
    colIdx.set(rows[i]!, rowPtr[i]!);
    value.set(cols[i]!, rowPtr[i]!);
  }

  const hs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = rowPtr[i]!; k < rowPtr[i + 1]!; k++) sum += value[k]!;
    hs[i] = sum;
  }

  return new SparseFilter({ rowPtr, colIdx, value }, hs, reverse);
}
