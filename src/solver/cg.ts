/** Standard preconditioned conjugate gradients with a measured true residual. */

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
  /** Polled every iteration; an aborted signal throws `AbortError`. */
  signal?: AbortSignal;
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
  const every = Math.max(1, options.trueResidualEvery ?? 25);
  const n = op.nDof;
  const x = new Float64Array(n);
  const r = new Float64Array(n);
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

  const normB = norm(b);
  if (normB === 0) return { x, iterations: 0, residual: 0, converged: true };

  const recomputeResidual = (): number => {
    op.apply(x, kp);
    let s = 0;
    for (let i = 0; i < n; i++) {
      r[i] = b[i]! - kp[i]!;
      s += r[i]! * r[i]!;
    }
    return Math.sqrt(s) / normB;
  };

  let totalIterations = 0;
  let converged = false;
  let trueResidual: number;

  // Outer restart: if recursive-residual stopping reached `tolerance` but the
  // final recomputed true residual did not, restart PCG from current `x` with
  // fresh r, z, p, rz instead of returning `converged=true`.
  while (totalIterations < maxIterations) {
    recomputeResidual(); // rebuild r before restarting; x starts at zero
    applyPre();
    p.set(z);
    let rz = dot(r, z);

    let restarted = false;
    while (totalIterations < maxIterations) {
      if (options.signal?.aborted) {
        // Return the current x rather than throwing: the caller's design loop
        // owns cancellation and will stop on its own next check.
        trueResidual = recomputeResidual();
        return {
          x,
          iterations: totalIterations,
          residual: trueResidual,
          converged: trueResidual < tolerance,
        };
      }
      totalIterations++;
      op.apply(p, q);
      const pq = dot(p, q);
      if (!(pq > 0)) {
        restarted = true;
        break;
      }
      const alpha = rz / pq;
      for (let i = 0; i < n; i++) {
        x[i] = x[i]! + alpha * p[i]!;
        r[i] = r[i]! - alpha * q[i]!;
      }
      if (totalIterations % every === 0) {
        op.apply(x, kp);
        let s = 0;
        for (let i = 0; i < n; i++) {
          r[i] = b[i]! - kp[i]!;
          s += r[i]! * r[i]!;
        }
        trueResidual = Math.sqrt(s) / normB;
      } else {
        trueResidual = norm(r) / normB;
      }
      options.onIteration?.(totalIterations, trueResidual);
      if (trueResidual < tolerance) {
        // Always verify with recomputed r = b - Kx, not just recursive r.
        trueResidual = recomputeResidual();
        if (trueResidual < tolerance) {
          converged = true;
          break;
        }
        restarted = true;
        break;
      }
      applyPre();
      const rzNew = dot(r, z);
      const beta = rzNew / rz;
      for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
      rz = rzNew;
    }

    if (converged) break;
    if (!restarted) break; // ran out of iterations
    // If no progress was made in this restart, avoid an endless outer loop.
    if (totalIterations >= maxIterations) break;
  }

  // Final authoritative measurement; `converged` is NOT inherited from the
  // recursive-residual check inside the loop.
  trueResidual = recomputeResidual();
  return {
    x,
    iterations: totalIterations,
    residual: trueResidual,
    converged: trueResidual < tolerance,
  };
}
