/** Matrix-free Galerkin coarse operator: A_c = R A_f P.
 *
 * Forming A_c this way keeps it SPD and variationally consistent with the fine
 * operator; a rediscretised coarse hex mesh was tried first and failed both
 * the convergence-factor gate and PCG's SPD assumption. The extra cost is one
 * prolongation, one fine matvec and one restriction per coarse matvec, which
 * is about one fine matvec per grid level in a V-cycle.
 */

import type { Operator } from "../../fem/operator.ts";
import type { Transfer } from "./transfers.ts";

export class GalerkinOperator implements Operator {
  readonly nDof: number;
  private readonly fine: Operator;
  private readonly transfer: Transfer;
  private readonly coarseFixed: Uint8Array;
  private readonly approxDiagonal: Float64Array;
  private readonly fineIn: Float64Array;
  private readonly fineOut: Float64Array;
  private readonly tmp: Float64Array;
  private denseCache: Float64Array | null = null;

  constructor(
    fine: Operator,
    transfer: Transfer,
    coarseFixed: Uint8Array,
    approxDiagonal: Float64Array,
  ) {
    this.fine = fine;
    this.transfer = transfer;
    this.coarseFixed = coarseFixed;
    this.approxDiagonal = approxDiagonal;
    this.nDof = transfer.coarseDof;
    this.fineIn = new Float64Array(fine.nDof);
    this.fineOut = new Float64Array(fine.nDof);
    this.tmp = new Float64Array(this.nDof);
  }

  apply(u: Float64Array, out: Float64Array): void {
    for (let i = 0; i < this.nDof; i++) this.tmp[i] = this.coarseFixed[i] ? 0 : u[i]!;
    this.transfer.prolong(this.tmp, this.fineIn);
    this.fine.apply(this.fineIn, this.fineOut);
    this.transfer.restrict(this.fineOut, out);
    for (let i = 0; i < this.nDof; i++) {
      if (this.coarseFixed[i]) out[i] = u[i]!;
    }
  }

  setApproxDiagonal(diag: Float64Array): void {
    this.approxDiagonal.set(diag);
    this.denseCache = null;
  }

  diagonal(out: Float64Array): void {
    out.set(this.approxDiagonal);
    for (let i = 0; i < this.nDof; i++) if (this.coarseFixed[i]) out[i] = 1;
  }

  /** Explicit matrix, used only on the coarsest grid for its direct solve. */
  dense(): Float64Array {
    if (this.denseCache) return this.denseCache;
    const n = this.nDof;
    const matrix = new Float64Array(n * n);
    const unit = new Float64Array(n);
    const column = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      unit.fill(0);
      unit[j] = 1;
      this.apply(unit, column);
      for (let i = 0; i < n; i++) matrix[i * n + j] = column[i]!;
    }
    this.denseCache = matrix;
    return matrix;
  }
}
