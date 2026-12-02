/** Right-preconditioned conjugate gradients with a measured true residual. */

import { dot, norm, type Operator } from "../fem/operator.ts";

/** Either a Jacobi diagonal or a full operator (e.g. a multigrid V-cycle). */
export interface Preconditioner {
  apply(r: Float64Array, out: Float64Array): void;
}

export interface PcgOptions {
  maxIterations?: number;
  tolerance?: number;
  /** Recompute r = b - Kx this often to stop recursive-residual drift. */
  trueResidualEvery?: number;
  onIteration?: (iteration: number, residual: number) => void;
}

export interface PcgResult {
  x: Float64Array;
  iterations: number;
  residual: number;
  converged: boolean;
}

export function pcg(
  op: Operator,
  b: Float64Array,
  pre: Float64Array | Preconditioner,
  options: PcgOptions = {},
): PcgResult {
  const maxIterations = options.maxIterations ?? 2000;
  const tolerance = options.tolerance ?? 1e-10;
  const every = options.trueResidualEvery ?? 25;
  const n = op.nDof;
  const x = new Float64Array(n);
  const r = Float64Array.from(b);
  const z = new Float64Array(n);
  const p = new Float64Array(n);
  const q = new Float64Array(n);
  const kp = new Float64Array(n);

  const diagonal = pre instanceof Float64Array ? pre : null;
  const applyPre = (): void => {
    if (diagonal) {
      for (let i = 0; i < n; i++) z[i] = r[i]! / diagonal[i]!;
    } else {
      (pre as Preconditioner).apply(r, z);
    }
  };
  applyPre();
  p.set(z);
  let rz = dot(r, z);
  const normB = norm(b);
  if (normB === 0) return { x, iterations: 0, residual: 0, converged: true };

  let iterations = 0;
  let converged = false;
  for (let it = 1; it <= maxIterations; it++) {
    iterations = it;
    op.apply(p, q);
    const pq = dot(p, q);
    if (!(pq > 0)) break;
    const alpha = rz / pq;
    for (let i = 0; i < n; i++) {
      x[i] = x[i]! + alpha * p[i]!;
      r[i] = r[i]! - alpha * q[i]!;
    }
    if (it % every === 0) {
      op.apply(x, kp);
      for (let i = 0; i < n; i++) r[i] = b[i]! - kp[i]!;
    }
    const residual = norm(r) / normB;
    options.onIteration?.(it, residual);
    if (residual < tolerance) {
      converged = true;
      break;
    }
    applyPre();
    const rzNew = dot(r, z);
    const beta = rzNew / rz;
    for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
    rz = rzNew;
  }

  // Always report a residual we measured, not the recursive one.
  op.apply(x, kp);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = b[i]! - kp[i]!;
    s += d * d;
  }
  return { x, iterations, residual: Math.sqrt(s) / normB, converged };
}
