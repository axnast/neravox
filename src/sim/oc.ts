/** Optimality-criteria update with the reference's log-λ bisection. */

import { BISECTION_REL_TOL, MAX_BISECTIONS, MOVE_LIMIT } from "../core/constants.ts";
import type { DensityFilter } from "./filter.ts";
import type { Projection } from "./heaviside.ts";
import type { Axis, SymmetryMap } from "./symmetry.ts";
import { applySymmetry, buildSymmetryMap, collapseSymmetry, expandSymmetry } from "./symmetry.ts";
import type { Grid } from "../core/grid.ts";
import { applyPassive, applyPassiveDesign, type PassiveMask } from "./passive.ts";

export interface OcOptions {
  /** Reverse the volume sum for the chaos probe. */
  reverse?: boolean;
  /**
   * Applied to the filtered field inside the bisection, so the volume
   * constraint is enforced on the projected (physical) density.
   */
  projection?: Projection;
  /**
   * Extra relative volume tolerance. The λ bisection alone can leave percent-
   * level volume error when the projection is sharp; 0 keeps the reference
   * behaviour (λ tolerance only).
   */
  volumeTolerance?: number;
  /** Design-variable move limit; defaults to the shared MOVE_LIMIT. */
  moveLimit?: number;
  /** Update damping in (0,1]; 1 is the undamped reference step. */
  relaxation?: number;
  /** Passive regions, applied to the design and physical fields. */
  passive?: PassiveMask;
  /**
   * Symmetry planes. The update runs on the reduced variable set (one value
   * per mirror orbit); the gradient is collapsed onto the representatives by
   * summing mirrored entries and the result is expanded to the full field
   * before filtering (D6).
   */
  symmetry?: { grid: Grid; axes: readonly Axis[]; map?: SymmetryMap };
}

export interface OcResult {
  x: Float64Array;
  /** Filtered, unprojected field (ρ̄). */
  filtered: Float64Array;
  /** Field the volume constraint was enforced on (ρ̄, or ρ̃ when projecting). */
  xPhys: Float64Array;
  lambda: number;
  bisections: number;
  change: number;
}

export function ocUpdate(
  x: Float64Array,
  dc: Float64Array,
  dv: Float64Array,
  filter: DensityFilter,
  ft: 1 | 2,
  volfrac: number,
  opts: OcOptions = {},
): OcResult {
  const n = x.length;
  const target = volfrac * n;
  let l1 = 0;
  let l2 = 1e9;
  let lmid = 0;
  const xnew: Float64Array = new Float64Array(n);
  let filtered: Float64Array = new Float64Array(n);
  let xPhysNew: Float64Array = new Float64Array(n);
  let bisections = 0;
  let volumeGap = Infinity;
  const volumeTolerance = opts.volumeTolerance ?? 0;
  const move = opts.moveLimit ?? MOVE_LIMIT;
  const relaxation = opts.relaxation ?? 1;

  // Reduced variables: one design value per mirror orbit. The gradient and the
  // volume sensitivity are symmetric fields, so their orbit sums differ from
  // the representative value only by the orbit size - the OC ratio is the same.
  const map = opts.symmetry
    ? (opts.symmetry.map ?? buildSymmetryMap(opts.symmetry.grid, opts.symmetry.axes))
    : null;
  const xReduced = map ? new Float64Array(map.reducedSize) : null;
  const dcReduced = map ? collapseSymmetry(dc, map) : null;
  const dvReduced = map ? collapseSymmetry(dv, map) : null;
  const xnewReduced = map ? new Float64Array(map.reducedSize) : null;
  if (map) {
    const start = collapseSymmetry(x, map);
    for (let r = 0; r < map.reducedSize; r++) {
      xReduced![r] = start[r]! / map.orbitSize[r]!;
    }
  }

  while (
    bisections < MAX_BISECTIONS &&
    ((l2 - l1) / (l1 + l2) > BISECTION_REL_TOL ||
      (volumeTolerance > 0 && volumeGap > volumeTolerance))
  ) {
    lmid = 0.5 * (l2 + l1);
    if (map) {
      for (let r = 0; r < map.reducedSize; r++) {
        const r0 = -dcReduced![r]! / dvReduced![r]! / lmid;
        const value = xReduced![r]!;
        // Saturated elements under a sharp projection have dc ≈ dv ≈ 0; keeping
        // x is the only stable choice when the ratio is not finite.
        const ratio = Number.isFinite(r0) ? value * Math.sqrt(Math.max(0, r0)) : value;
        let next = Math.max(0, Math.max(value - move, Math.min(1, Math.min(value + move, ratio))));
        if (relaxation < 1) next = value + relaxation * (next - value);
        xnewReduced![r] = next;
      }
      const full = expandSymmetry(xnewReduced!, map);
      xnew.set(full);
    } else {
      for (let e = 0; e < n; e++) {
        const r = -dc[e]! / dv[e]! / lmid;
        const ratio = Number.isFinite(r) ? x[e]! * Math.sqrt(Math.max(0, r)) : x[e]!;
        xnew[e] = Math.max(0, Math.max(x[e]! - move, Math.min(1, Math.min(x[e]! + move, ratio))));
      }
      if (relaxation < 1) {
        for (let e = 0; e < n; e++) xnew[e] = x[e]! + relaxation * (xnew[e]! - x[e]!);
      }
    }
    if (opts.passive) applyPassiveDesign(xnew, opts.passive);
    // Only the passive pass can break the symmetry the reduced expansion just
    // established (a non-symmetric mask). Without passive regions the field is
    // symmetric by construction, so the averaging would be a wasted pass on
    // every bisection step.
    if (opts.passive && opts.symmetry) {
      applySymmetry(xnew, opts.symmetry.grid, opts.symmetry.axes);
    }
    filtered = ft === 1 ? xnew.slice() : filter.forward(xnew);
    xPhysNew = opts.projection ? opts.projection.forward(filtered) : filtered;
    if (opts.passive) applyPassive(xPhysNew, opts.passive);

    let sum = 0;
    if (opts.reverse) {
      for (let e = n - 1; e >= 0; e--) sum += xPhysNew[e]!;
    } else {
      for (let e = 0; e < n; e++) sum += xPhysNew[e]!;
    }
    if (sum > target) l1 = lmid;
    else l2 = lmid;
    bisections++;
    volumeGap = Math.abs(sum - target) / target;
  }

  let change = 0;
  for (let e = 0; e < n; e++) change = Math.max(change, Math.abs(xnew[e]! - x[e]!));

  return { x: xnew, filtered, xPhys: xPhysNew, lambda: lmid, bisections, change };
}
