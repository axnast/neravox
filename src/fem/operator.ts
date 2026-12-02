/** The only linear-algebra surface the solver knows about. */

export interface Operator {
  readonly nDof: number;
  /** out = K u, with fixed DOFs masked to identity. */
  apply(u: Float64Array, out: Float64Array): void;
  /** Jacobi diagonal, with fixed DOFs set to 1. */
  diagonal(out: Float64Array): void;
}

/** y += alpha*x. Kept as a named primitive so CPU and GPU paths cannot drift. */
export function axpy(y: Float64Array, alpha: number, x: Float64Array): void {
  for (let i = 0; i < y.length; i++) y[i] = y[i]! + alpha * x[i]!;
}

export function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export function norm(a: Float64Array): number {
  return Math.sqrt(dot(a, a));
}
