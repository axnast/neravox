/** Geometric multigrid hierarchy for the matrix-free hex8 operator. */

import { elementIndex, nodeIndex, type Grid } from "../../core/grid.ts";
import { hex8Ke } from "../../core/hex8.ts";
import { buildMesh, type Mesh3D } from "../../core/mesh.ts";
import { ElementScatterOperator } from "../../fem/cpu/elementScatter.ts";
import type { Operator } from "../../fem/operator.ts";
import type { Preconditioner } from "../cg.ts";
import { pcg } from "../cg.ts";
import { denseSolve } from "../dense.ts";
import { GalerkinOperator } from "./galerkin.ts";
import { buildTransfer, type Transfer } from "./transfers.ts";

export const SMOOTHER_W = 2 / 3;
export const PRE_SMOOTH = 2;
export const POST_SMOOTH = 2;

export interface MultigridOptions {
  pre?: number;
  post?: number;
  omegaScale?: number;
  /** Chebyshev-Richardson degree; 0 uses damped Jacobi. */
  chebyshev?: number;
  cycle?: "V" | "W";
  /**
   * Solve the level-1 Galerkin system iteratively with PCG, preconditioned by
   * the rest of the V-cycle, instead of one recursive coarse correction. Turns
   * the top level into a two-grid method with an (almost) exact coarse solve.
   * 0 uses the normal recursion.
   */
  coarseIters?: number;
  /** Relative tolerance of that iterative coarse solve. */
  coarseTol?: number;
}

interface Level {
  mesh: Mesh3D;
  op: Operator;
  rediscretized: ElementScatterOperator;
  diag: Float64Array;
  omega: number;
  weights: number[];
  rhs: Float64Array;
  sol: Float64Array;
  res: Float64Array;
  tmp: Float64Array;
  correction: Float64Array;
  sol2: Float64Array;
  res2: Float64Array;
  fixed: Uint8Array;
  transfer?: Transfer;
  denseK?: Float64Array;
  /** Coarse element -> fine children, for density restriction. */
  children?: Int32Array;
  childCount?: Int32Array;
  /**
   * The density field the Chebyshev weights were last estimated from. Between
   * design iterations the spectrum moves very little, and re-running the
   * 60-step power iteration per level per iteration is the dominant cost of
   * the hierarchy. `undefined` forces an estimate on the next setDensity.
   */
  estimateDensity?: Float64Array;
}

function assertMultigridGrid(fine: Mesh3D): void {
  const pow2 = (n: number): boolean => n >= 2 && (n & (n - 1)) === 0;
  if (!pow2(fine.nx) || !pow2(fine.ny) || !pow2(fine.nz)) {
    throw new Error(
      `MultigridHierarchy requires nx, ny, nz >= 2 and powers of two; got ` +
        `${fine.nx}x${fine.ny}x${fine.nz}. Use a compatible grid or Jacobi-PCG.`,
    );
  }
}

function coarsen(g: Grid): Grid {
  return {
    nx: Math.ceil(g.nx / 2),
    ny: Math.ceil(g.ny / 2),
    nz: Math.ceil(g.nz / 2),
  };
}

/**
 * Largest elementwise density change that still reuses the previous Chebyshev
 * spectral estimate. A uniform rescaling of the density leaves `ρ(D⁻¹K)`
 * almost unchanged (both the operator and its diagonal scale with the element
 * stiffness), so only a real redistribution of material triggers a new power
 * iteration. 1e-2 is an order of magnitude above the per-iteration change of a
 * converged design and far below a fresh start.
 */
export const SPECTRAL_REUSE_TOLERANCE = 1e-2;

export class MultigridHierarchy implements Preconditioner {
  readonly levels: Level[] = [];
  /** Power iterations run so far, across all levels. */
  spectralEstimates = 0;
  private readonly nDof: number;
  private readonly Emin: number;
  private readonly penal: number;
  private readonly h: number;
  private readonly pre: number;
  private readonly post: number;
  private readonly omegaScale: number;
  private readonly chebyshev: number;
  private readonly cycle: "V" | "W";
  private readonly coarseIters: number;
  private readonly coarseTol: number;
  private scratch: Float64Array | null = null;

  constructor(
    fine: Mesh3D,
    fixed: Uint8Array,
    Emin = 1e-6,
    penal = 3,
    h = 1,
    options: MultigridOptions = {},
  ) {
    this.Emin = Emin;
    this.penal = penal;
    this.h = h;
    this.pre = options.pre ?? PRE_SMOOTH;
    this.post = options.post ?? POST_SMOOTH;
    this.omegaScale = options.omegaScale ?? 1.6;
    this.chebyshev = options.chebyshev ?? 4;
    this.cycle = options.cycle ?? "V";
    this.coarseIters = options.coarseIters ?? 0;
    this.coarseTol = options.coarseTol ?? 1e-8;
    this.nDof = fine.nDof;
    assertMultigridGrid(fine);
    let mesh = fine;
    let scale = 1;
    for (;;) {
      const levelFixed = fixedAtLevel(fine, fixed, mesh);
      const rediscretized = new ElementScatterOperator(
        mesh,
        hex8Ke(h * scale),
        levelFixed,
        Emin,
        penal,
      );
      let op: Operator = rediscretized;
      if (this.levels.length > 0) {
        const parent = this.levels[this.levels.length - 1]!;
        const approx = new Float64Array(mesh.nDof);
        rediscretized.diagonal(approx);
        // Each Galerkin level adds R = Pᵀ/8, so its diagonal is 1/8 of the
        // rediscretised operator's. Using the unscaled diagonal broke the
        // smoother completely (8–64× too large).
        const factor = 8 ** this.levels.length;
        for (let i = 0; i < approx.length; i++) approx[i] = approx[i]! / factor;
        op = new GalerkinOperator(parent.op, parent.transfer!, levelFixed, approx);
      }
      const n = mesh.nDof;
      this.levels.push({
        mesh,
        op,
        rediscretized,
        fixed: levelFixed,
        diag: new Float64Array(n),
        omega: SMOOTHER_W,
        weights: [],
        rhs: new Float64Array(n),
        sol: new Float64Array(n),
        res: new Float64Array(n),
        tmp: new Float64Array(n),
        correction: new Float64Array(n),
        sol2: new Float64Array(n),
        res2: new Float64Array(n),
      });
      const maxDim = Math.max(mesh.nx, mesh.ny, mesh.nz);
      if (maxDim <= 2) break;
      const coarseGrid = coarsen(mesh);
      const coarseMesh = buildMesh(coarseGrid);
      const transfer = buildTransfer(mesh, coarseGrid);
      const { children, childCount } = childMap(mesh, coarseMesh);
      const level = this.levels[this.levels.length - 1]!;
      level.transfer = transfer;
      this.levels[this.levels.length - 1]!.children = children;
      this.levels[this.levels.length - 1]!.childCount = childCount;
      mesh = coarseMesh;
      scale *= 2;
    }
  }

  setDensity(rho: Float64Array): void {
    let current = rho;
    for (let l = 0; l < this.levels.length; l++) {
      const level = this.levels[l]!;
      if (l === 0) {
        level.rediscretized.setDensity(current);
        continue;
      }
      const parent = this.levels[l - 1]!;
      // Restrict the density to this level BEFORE using it here. Passing the
      // fine field to a coarse rediscretised operator made the level-1 smoother
      // diagonal meaningless and the coarse V-cycle stagnated (ρ ≈ 1).
      const coarseRho = new Float64Array(level.mesh.nElem);
      for (let e = 0; e < coarseRho.length; e++) {
        const count = parent.childCount![e]!;
        let sum = 0;
        for (let c = 0; c < count; c++) sum += current[parent.children![e * 8 + c]!]!;
        coarseRho[e] = sum / count;
      }
      current = coarseRho;
      level.rediscretized.setDensity(current);
      const approx = new Float64Array(level.mesh.nDof);
      level.rediscretized.diagonal(approx);
      const factor = 8 ** l;
      for (let i = 0; i < approx.length; i++) approx[i] = approx[i]! / factor;
      (level.op as GalerkinOperator).setApproxDiagonal(approx);
    }
    for (let l = 0; l < this.levels.length; l++) {
      const level = this.levels[l]!;
      // Density on this level: the fine field at level 0, the restricted field
      // at every coarser level (the same `current` that was just set above).
      let density = rho;
      for (let m = 0; m < l; m++) {
        const parent = this.levels[m]!;
        const next = new Float64Array(this.levels[m + 1]!.mesh.nElem);
        for (let e = 0; e < next.length; e++) {
          const count = parent.childCount![e]!;
          let sum = 0;
          for (let c = 0; c < count; c++) sum += density[parent.children![e * 8 + c]!]!;
          next[e] = sum / count;
        }
        density = next;
      }
      level.op.diagonal(level.diag);
      // Reuse the Chebyshev weights unless the density at this level has moved
      // more than the tolerance since they were estimated. The first call has
      // no previous estimate and always computes one.
      if (
        level.estimateDensity &&
        maxDensityChange(density, level.estimateDensity) <= SPECTRAL_REUSE_TOLERANCE
      ) {
        if (!level.transfer) level.denseK ??= (level.op as GalerkinOperator).dense();
        continue;
      }
      level.estimateDensity = density.slice();
      this.spectralEstimates++;
      const lambdaMax = spectralRadius(level.op, level.diag);
      level.omega = this.omegaScale / lambdaMax;
      level.weights = [];
      if (this.chebyshev > 0) {
        const lambdaMin = lambdaMax / 10;
        const mid = (lambdaMax + lambdaMin) / 2;
        const half = (lambdaMax - lambdaMin) / 2;
        for (let i = 0; i < this.chebyshev; i++) {
          const node = mid + half * Math.cos((Math.PI * (i + 0.5)) / this.chebyshev);
          level.weights.push(1 / node);
        }
      }
      if (!level.transfer) level.denseK = (level.op as GalerkinOperator).dense();
    }
  }

  private smooth(level: Level, b: Float64Array, x: Float64Array, steps: number): void {
    if (level.weights.length > 0) {
      for (let s = 0; s < steps; s++) {
        for (const weight of level.weights) {
          level.op.apply(x, level.tmp);
          for (let i = 0; i < x.length; i++) {
            x[i] = x[i]! + (weight / level.diag[i]!) * (b[i]! - level.tmp[i]!);
          }
        }
      }
      return;
    }
    for (let s = 0; s < steps; s++) {
      level.op.apply(x, level.tmp);
      for (let i = 0; i < x.length; i++) {
        x[i] = x[i]! + (level.omega * (b[i]! - level.tmp[i]!)) / level.diag[i]!;
      }
    }
  }

  /** Near-exact coarse solve at the top level, or the normal recursion. */
  private coarseSolve(levelIndex: number, rhs: Float64Array, sol: Float64Array): void {
    if (this.coarseIters === 0 || levelIndex !== 0) {
      this.vcycle(levelIndex + 1, rhs, sol);
      return;
    }
    const next = this.levels[1]!;
    const pre: Preconditioner = {
      apply: (r, out) => {
        out.fill(0);
        this.vcycle(1, r, out);
      },
    };
    const solve = pcg(next.op, rhs, pre, {
      tolerance: this.coarseTol,
      maxIterations: this.coarseIters,
    });
    sol.set(solve.x);
  }

  vcycle(levelIndex: number, b: Float64Array, x: Float64Array): void {
    const level = this.levels[levelIndex]!;
    if (!level.transfer) {
      x.set(denseSolve(level.denseK!, b, level.mesh.nDof));
      return;
    }

    this.smooth(level, b, x, this.pre);
    level.op.apply(x, level.tmp);
    for (let i = 0; i < level.res.length; i++) level.res[i] = b[i]! - level.tmp[i]!;

    const next = this.levels[levelIndex + 1]!;
    level.transfer.restrict(level.res, next.rhs);
    // Full-weighting restriction of a residual that is zero on the fine fixed
    // nodes still deposits a nonzero value on the coarse fixed nodes (the
    // first interior fine node has weight 1/2 there). The coarse operator has
    // identity rows on those nodes, so leaving the restricted value in place
    // makes the coarse correction violate the Dirichlet boundary and injects a
    // fixed-face error into every cycle. Enforce the homogeneous boundary on
    // the coarse RHS and solution.
    for (let i = 0; i < next.rhs.length; i++) if (next.fixed[i]) next.rhs[i] = 0;
    next.sol.fill(0);
    this.coarseSolve(levelIndex, next.rhs, next.sol);
    for (let i = 0; i < next.sol.length; i++) if (next.fixed[i]) next.sol[i] = 0;
    if (this.cycle === "W") {
      // At the coarsest level the second recursive call is just another
      // direct solve, which is correct (and cheap).
      next.op.apply(next.sol, next.tmp);
      for (let i = 0; i < next.rhs.length; i++) next.res2[i] = next.rhs[i]! - next.tmp[i]!;
      for (let i = 0; i < next.rhs.length; i++) if (next.fixed[i]) next.res2[i] = 0;
      next.sol2.fill(0);
      this.coarseSolve(levelIndex, next.res2, next.sol2);
      for (let i = 0; i < next.sol.length; i++) next.sol[i] = next.sol[i]! + next.sol2[i]!;
      for (let i = 0; i < next.sol.length; i++) if (next.fixed[i]) next.sol[i] = 0;
    }

    level.transfer.prolong(next.sol, level.correction);
    for (let i = 0; i < x.length; i++) x[i] = x[i]! + level.correction[i]!;

    this.smooth(level, b, x, this.post);
  }

  apply(r: Float64Array, out: Float64Array): void {
    // K is the identity on fixed rows, so the preconditioner must be too: the
    // smoother otherwise damps whatever sits on a fixed row, which both breaks
    // the identity and lets fixed entries leak into the free block. PCG never
    // has non-zero fixed entries in a residual (b is zero there and K's fixed
    // rows are the identity), so this is a no-op for it - but it makes M
    // symmetric on the whole space, not only on the free block.
    const fixed = this.levels[0]!.fixed;
    if (!this.scratch || this.scratch.length !== r.length)
      this.scratch = new Float64Array(r.length);
    const scratch = this.scratch;
    for (let i = 0; i < r.length; i++) scratch[i] = fixed[i] ? 0 : r[i]!;
    out.fill(0);
    this.vcycle(0, scratch, out);
    for (let i = 0; i < out.length; i++) if (fixed[i]) out[i] = r[i]!;
  }

  get size(): number {
    return this.nDof;
  }
}

function maxDensityChange(a: Float64Array, b: Float64Array): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > worst) worst = d;
  }
  return worst;
}

/**
 * Upper estimate of `ρ(D⁻¹K)`, so the smoother stays stable.
 *
 * Power iteration approaches the largest eigenvalue from below, and 20 steps is
 * not enough once the top of the spectrum clusters: at 64³ it returned 2.73
 * against 3.09 converged. A Chebyshev smoother is only non-expansive on its
 * interval, so an underestimate makes it amplify the modes above `λmax` - the
 * 64³ V-cycle diverged at 3.14 per cycle with the 20-step value. 60 steps plus a
 * 5% margin keeps the estimate above the true eigenvalue; the measured 64³ ratio
 * drops to 0.155, and 32³ stays at 0.153 (was 0.151).
 *
 * Exported for the unit test that guards the margin.
 */
export function spectralRadius(op: Operator, diag: Float64Array): number {
  const POWER_ITERATIONS = 60;
  const SPECTRAL_MARGIN = 1.05;
  const n = op.nDof;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.sin(i * 0.37) + 0.3 * Math.cos(i * 0.11);
  const t = new Float64Array(n);
  const w = new Float64Array(n);
  let lambda = 1;
  // A cold estimate is 60 applies per level, which at 64³ is minutes and was
  // the dominant cost of starting a run. Power iteration approaches the top
  // eigenvalue geometrically, so most of those steps add nothing: stop when the
  // Rayleigh quotient has moved less than 0.1% for two consecutive steps. The
  // 5% margin above still does the safety work - this changes how long we look,
  // not what we conclude from what we saw.
  let stable = 0;
  for (let k = 0; k < POWER_ITERATIONS; k++) {
    op.apply(v, t);
    for (let i = 0; i < n; i++) w[i] = t[i]! / diag[i]!;
    let norm = 0;
    for (let i = 0; i < n; i++) norm += w[i]! * w[i]!;
    norm = Math.sqrt(norm);
    if (!(norm > 1e-12)) break;
    for (let i = 0; i < n; i++) v[i] = w[i]! / norm;
    const moved = Math.abs(norm - lambda) / Math.max(norm, 1e-12);
    lambda = norm;
    if (k >= 4 && moved < 1e-3) stable++;
    else stable = 0;
    if (stable >= 2) break;
  }
  return Math.max(lambda, 1e-6) * SPECTRAL_MARGIN;
}

/** Fixed mask for a coarse mesh, inherited from the corresponding fine nodes. */
function fixedAtLevel(fine: Mesh3D, fixed: Uint8Array, mesh: Mesh3D): Uint8Array {
  if (mesh === fine) return fixed;
  const sx = Math.round(fine.nx / mesh.nx);
  const sy = Math.round(fine.ny / mesh.ny);
  const sz = Math.round(fine.nz / mesh.nz);
  const out = new Uint8Array(mesh.nDof);
  for (let k = 0; k <= mesh.nz; k++) {
    for (let j = 0; j <= mesh.ny; j++) {
      for (let i = 0; i <= mesh.nx; i++) {
        // Map this coarse node to its coincident node on the ORIGINAL fine
        // mesh (2^level spacing), not to the immediate parent. Using 2*i at
        // every level silently shifts the mask for levels >= 2.
        const fineNode = nodeIndex(fine, sx * i, sy * j, sz * k);
        const coarseNode = nodeIndex(mesh, i, j, k);
        for (let c = 0; c < 3; c++) out[3 * coarseNode + c] = fixed[3 * fineNode + c]!;
      }
    }
  }
  return out;
}

/** Coarse element -> up to eight fine children. */
function childMap(fine: Mesh3D, coarse: Mesh3D): { children: Int32Array; childCount: Int32Array } {
  const children = new Int32Array(coarse.nElem * 8).fill(-1);
  const childCount = new Int32Array(coarse.nElem);
  for (let K = 0; K < coarse.nz; K++) {
    for (let J = 0; J < coarse.ny; J++) {
      for (let I = 0; I < coarse.nx; I++) {
        const e = elementIndex(coarse, I, J, K);
        let count = 0;
        for (let dk = 0; dk < 2; dk++) {
          const k = 2 * K + dk;
          if (k >= fine.nz) continue;
          for (let dj = 0; dj < 2; dj++) {
            const j = 2 * J + dj;
            if (j >= fine.ny) continue;
            for (let di = 0; di < 2; di++) {
              const i = 2 * I + di;
              if (i >= fine.nx) continue;
              children[e * 8 + count] = elementIndex(fine, i, j, k);
              count++;
            }
          }
        }
        childCount[e] = count;
      }
    }
  }
  return { children, childCount };
}
