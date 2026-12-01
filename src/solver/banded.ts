/**
 * Dense banded LDLᵀ factorisation in f64, no pivoting (the assembled matrix is
 * SPD once fixed DOFs are masked to identity). This is the 2D reference solver:
 * the 88-line listing uses a direct solve, and replacing it with PCG would make
 * the golden trajectory incomparable. It doubles as the small-grid oracle for
 * milestone 2's PCG gate.
 */

export class BandedMatrix {
  readonly n: number;
  readonly bw: number;
  private readonly band: Float64Array;
  private readonly stride: number;

  constructor(n: number, bw: number) {
    this.n = n;
    this.bw = Math.min(bw, n - 1);
    this.stride = this.bw + 1;
    this.band = new Float64Array(n * this.stride);
  }

  /** Add to A(i,j), with i >= j. */
  add(i: number, j: number, value: number): void {
    let row = i;
    let col = j;
    if (row < col) {
      const tmp = row;
      row = col;
      col = tmp;
    }
    const k = row - col;
    if (k > this.bw) throw new Error(`band overflow: ${row}-${col} > ${this.bw}`);
    this.band[row * this.stride + k] = this.band[row * this.stride + k]! + value;
  }

  get(i: number, j: number): number {
    if (i >= j) return this.band[i * this.stride + (i - j)]!;
    return this.band[j * this.stride + (j - i)]!;
  }

  /** Mask a DOF to identity, zeroing its row and column. */
  setIdentity(d: number): void {
    // band[i,k] is A(i, i-k): a row is a contiguous run at i = d,
    // a column is the diagonal-offset run at i > d.
    for (let k = 0; k <= this.bw; k++) this.band[d * this.stride + k] = 0;
    this.band[d * this.stride] = 1;
    for (let i = d + 1; i <= Math.min(this.n - 1, d + this.bw); i++) {
      this.band[i * this.stride + (i - d)] = 0;
    }
  }

  solve(rhs: Float64Array): Float64Array {
    const n = this.n;
    const bw = this.bw;
    const stride = this.stride;
    const d = new Float64Array(n);
    const band = this.band;

    // In-place LDLᵀ: the strict lower band holds L, the diagonal holds D.
    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - bw);
      for (let j = lo; j < i; j++) {
        let s = band[i * stride + (i - j)]!;
        for (let k = lo; k < j; k++) {
          s -= band[i * stride + (i - k)]! * d[k]! * band[j * stride + (j - k)]!;
        }
        band[i * stride + (i - j)] = s / d[j]!;
      }
      let diag = band[i * stride]!;
      for (let k = lo; k < i; k++) {
        const l = band[i * stride + (i - k)]!;
        diag -= l * d[k]! * l;
      }
      if (!(diag > 0)) throw new Error(`banded LDLᵀ: non-positive pivot at ${i}: ${diag}`);
      d[i] = diag;
    }

    const y = Float64Array.from(rhs);
    for (let i = 1; i < n; i++) {
      const lo = Math.max(0, i - bw);
      let s = y[i]!;
      for (let j = lo; j < i; j++) s -= band[i * stride + (i - j)]! * y[j]!;
      y[i] = s;
    }
    for (let i = 0; i < n; i++) y[i] = y[i]! / d[i]!;
    for (let i = n - 2; i >= 0; i--) {
      const hi = Math.min(n - 1, i + bw);
      let s = y[i]!;
      for (let j = i + 1; j <= hi; j++) s -= band[j * stride + (j - i)]! * y[j]!;
      y[i] = s;
    }
    return y;
  }
}
