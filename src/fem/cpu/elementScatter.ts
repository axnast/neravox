/** Matrix-free K·u by element scatter, with a sparse per-element matrix. */

import { E_MIN } from "../../core/constants.ts";
import { sparseKe } from "../../core/hex8.ts";
import type { Mesh3D } from "../../core/mesh.ts";
import type { Operator } from "../operator.ts";

export class ElementScatterOperator implements Operator {
  readonly nDof: number;
  private readonly mesh: Mesh3D;
  private readonly ke: Float64Array;
  private readonly fixed: Uint8Array;
  private readonly Emin: number;
  private readonly factors: Float64Array;
  private readonly ue = new Float64Array(24);
  private readonly ze = new Float64Array(24);
  private readonly sk: ReturnType<typeof sparseKe>;

  constructor(mesh: Mesh3D, ke: Float64Array, fixed: Uint8Array, Emin = E_MIN, penal = 3) {
    // setDensity and the callers' sensitivities are written for p=3. Reject any
    // other penalty instead of silently computing the wrong stiffness.
    if (penal !== 3) {
      throw new Error(`ElementScatterOperator implements SIMP p=3; got penal=${penal}`);
    }
    this.mesh = mesh;
    this.ke = ke;
    this.fixed = fixed;
    this.Emin = Emin;
    this.nDof = mesh.nDof;
    this.factors = new Float64Array(mesh.nElem).fill(1);
    this.sk = sparseKe(ke);
  }

  /** SIMP stiffness factors, recomputed once per design iteration. */
  setDensity(rho: Float64Array | Float32Array): void {
    for (let e = 0; e < this.factors.length; e++) {
      const r = rho[e]!;
      this.factors[e] = this.Emin + r * r * r * (1 - this.Emin);
    }
  }

  apply(u: Float64Array, out: Float64Array): void {
    out.fill(0);
    const { edof } = this.mesh;
    const { rows, cols, values } = this.sk;
    const nnz = values.length;
    const { ue, ze } = this;

    for (let e = 0; e < this.mesh.nElem; e++) {
      const base = e * 24;
      for (let a = 0; a < 24; a++) ue[a] = u[edof[base + a]!]!;
      ze.fill(0);
      for (let n = 0; n < nnz; n++) {
        const row = rows[n]!;
        ze[row] = ze[row]! + values[n]! * ue[cols[n]!]!;
      }
      const f = this.factors[e]!;
      for (let a = 0; a < 24; a++) {
        const d = edof[base + a]!;
        if (this.fixed[d]) continue;
        out[d] = out[d]! + f * ze[a]!;
      }
    }
    for (let d = 0; d < this.nDof; d++) if (this.fixed[d]) out[d] = u[d]!;
  }

  diagonal(out: Float64Array): void {
    out.fill(0);
    const { edof } = this.mesh;
    for (let e = 0; e < this.mesh.nElem; e++) {
      const f = this.factors[e]!;
      const base = e * 24;
      for (let a = 0; a < 24; a++) {
        const d = edof[base + a]!;
        if (this.fixed[d]) continue;
        out[d] = out[d]! + f * this.ke[a * 24 + a]!;
      }
    }
    for (let d = 0; d < this.nDof; d++) if (this.fixed[d]) out[d] = 1;
  }

  /** Assemble a dense K for the small-grid parity gate (test only). */
  dense(): Float64Array {
    const n = this.nDof;
    const k = new Float64Array(n * n);
    const { edof } = this.mesh;
    for (let e = 0; e < this.mesh.nElem; e++) {
      const f = this.factors[e]!;
      const base = e * 24;
      for (let a = 0; a < 24; a++) {
        const da = edof[base + a]!;
        for (let b = 0; b < 24; b++) {
          const db = edof[base + b]!;
          k[da * n + db] = k[da * n + db]! + f * this.ke[a * 24 + b]!;
        }
      }
    }
    for (let d = 0; d < n; d++) {
      if (!this.fixed[d]) continue;
      for (let j = 0; j < n; j++) {
        k[d * n + j] = 0;
        k[j * n + d] = 0;
      }
      k[d * n + d] = 1;
    }
    return k;
  }
}
