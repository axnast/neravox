/** Jacobi preconditioner: z = diag(K)^-1 r. */

export function applyJacobi(diag: Float64Array, r: Float64Array, out: Float64Array): void {
  for (let i = 0; i < out.length; i++) {
    const d = diag[i]!;
    if (!(d > 0)) throw new Error(`non-positive Jacobi diagonal at ${i}: ${d}`);
    out[i] = r[i]! / d;
  }
}
