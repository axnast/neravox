/**
 * Heaviside projection (Wang, Lazarov & Sigmund 2011), shared by the CPU paths.
 *
 *   ρ̃ = (tanh(βη) + tanh(β(ρ̄ − η))) / (tanh(βη) + tanh(β(1 − η)))
 *
 * β = 1 is close to the identity; β → ∞ becomes a sharp step at η. The sharp
 * limit is approached by continuation, not by starting at a large β: the
 * unprojected design has to exist before the projection can sharpen it.
 */

export interface Projection {
  readonly beta: number;
  readonly eta: number;
  /** ρ̄ ↦ ρ̃ */
  forward(filtered: Float64Array): Float64Array;
  /** dρ̃/dρ̄, elementwise. */
  derivative(filtered: Float64Array): Float64Array;
}

/** The registered schedule for G5.1. */
export const CONTINUATION_BETAS: readonly number[] = [1, 2, 4, 8, 16, 32];

export function heaviside(beta: number, eta = 0.5): Projection {
  if (!(beta > 0)) throw new Error(`Heaviside beta must be positive, got ${beta}`);
  if (!(eta > 0 && eta < 1)) throw new Error(`Heaviside eta must be in (0,1), got ${eta}`);
  const denom = Math.tanh(beta * eta) + Math.tanh(beta * (1 - eta));
  return {
    beta,
    eta,
    forward(filtered: Float64Array): Float64Array {
      const out = new Float64Array(filtered.length);
      for (let e = 0; e < filtered.length; e++) {
        out[e] = (Math.tanh(beta * eta) + Math.tanh(beta * (filtered[e]! - eta))) / denom;
      }
      return out;
    },
    derivative(filtered: Float64Array): Float64Array {
      const out = new Float64Array(filtered.length);
      for (let e = 0; e < filtered.length; e++) {
        const t = Math.tanh(beta * (filtered[e]! - eta));
        out[e] = (beta * (1 - t * t)) / denom;
      }
      return out;
    },
  };
}

/** β for a 1-based design iteration under a fixed number of iterations per β. */
export function betaAt(
  iteration: number,
  betas: readonly number[],
  iterationsPerBeta: number,
): number {
  if (betas.length === 0) throw new Error("beta schedule is empty");
  if (!(iterationsPerBeta >= 1))
    throw new Error(`iterationsPerBeta must be >= 1, got ${iterationsPerBeta}`);
  const index = Math.min(betas.length - 1, Math.floor((iteration - 1) / iterationsPerBeta));
  return betas[index]!;
}
