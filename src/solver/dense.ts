/** Test-only dense reference solve (LDLᵀ, no pivoting, SPD). */

export function denseSolve(a: Float64Array, b: Float64Array, n: number): Float64Array {
  const m = Float64Array.from(a);
  for (let j = 0; j < n; j++) {
    const d = m[j * n + j]!;
    if (!(d > 0)) throw new Error(`dense LDLᵀ pivot ${j} = ${d}`);
    for (let i = j + 1; i < n; i++) m[i * n + j] = m[i * n + j]! / d;
    // A[i,k] -= L[i,j] * D[j] * L[k,j] for i,k > j. Both factors live in
    // column j (rows i and k), so the second index must be `j`, not `k`.
    for (let i = j + 1; i < n; i++) {
      const lij = m[i * n + j]! * d;
      for (let k = j + 1; k <= i; k++) {
        m[i * n + k] = m[i * n + k]! - lij * m[k * n + j]!;
      }
    }
  }
  const y = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) y[i] = y[i]! - m[i * n + j]! * y[j]!;
  }
  for (let i = 0; i < n; i++) y[i] = y[i]! / m[i * n + i]!;
  for (let i = n - 2; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) y[i] = y[i]! - m[j * n + i]! * y[j]!;
  }
  return y;
}

/** ‖A − Aᵀ‖ / ‖A‖, using the Frobenius norm. */
export function asymmetry(a: Float64Array, n: number): number {
  let diff = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = a[i * n + j]!;
      diff += (v - a[j * n + i]!) ** 2;
      total += v * v;
    }
  }
  return Math.sqrt(diff / total);
}
