/**
 * The problems the app can run, as data.
 *
 * Before this, `app.ts` imported `cantilever3D` directly and owned a single
 * hard-coded grid list, so the four held-out problems existed only in
 * `scripts/m6-heldout.mjs`. A registry keeps the defaults (grids, volume target,
 * notes) next to each other and lets the UI build its controls from it; the
 * solver still sees an ordinary `Problem3D`.
 *
 * The registered grids are the ones the gates measured at (`docs/gates/`), not
 * the largest a device can hold: a result you cannot compare with a record is
 * not useful.
 *
 * "Volume fraction" is always relative to the designable region, not the
 * enclosing block: for the L-bracket that is 75% of the block, so the global
 * constraint passed to the optimiser is `volfrac * materialFraction`. The
 * builder does that conversion; the UI never sees it.
 */

import { cantilever3D, type Problem3D } from "../fem/problems/cantilever.ts";
import { bridge3D } from "../fem/problems/bridge.ts";
import { lBracket3D, lBracketMask } from "../fem/problems/lBracket.ts";
import { mountingPlate3D } from "../fem/problems/mountingPlate.ts";
import { torsionBlock3D } from "../fem/problems/torsionBlock.ts";
import type { PassiveMask } from "../sim/passive.ts";

export interface ProblemGrid {
  label: string;
  nx: number;
  ny: number;
  nz: number;
}

export interface ProblemSpec {
  id: string;
  label: string;
  /** Builds the problem at a grid and a volume target. */
  build: (nx: number, ny: number, nz: number, volfrac: number) => Problem3D;
  /** Registered grid first; it is the default. */
  grids: readonly ProblemGrid[];
  /** Default volume target, as a fraction of the *designable* region. */
  defaultVolfrac: number;
  /** What the volume fraction means, when it is not the whole block. */
  volumeNote?: string;
  /** One line describing the supports and the load. */
  note: string;
  /**
   * A mask the problem itself requires (L-bracket carves its L with a void
   * quadrant). When present the user's passive preset is disabled, because two
   * independent prescriptions can contradict each other.
   */
  mask?: (grid: { nx: number; ny: number; nz: number }) => PassiveMask;
}

export const PROBLEMS: readonly ProblemSpec[] = [
  {
    id: "cantilever",
    label: "Cantilever (gate case)",
    build: cantilever3D,
    grids: [
      { label: "32 × 16 × 16 (gate size)", nx: 32, ny: 16, nz: 16 },
      { label: "16 × 8 × 8 (quick)", nx: 16, ny: 8, nz: 8 },
      { label: "48 × 24 × 24 (slow)", nx: 48, ny: 24, nz: 24 },
    ],
    defaultVolfrac: 0.3,
    note: "Clamped at x = 0, loaded at the tip (x = L) in -y. Compliance objective, volume constraint.",
  },
  {
    id: "bridge",
    label: "Bridge (H1)",
    build: (nx, ny, nz, volfrac) => bridge3D(nx, ny, nz, volfrac),
    grids: [
      { label: "32 × 16 × 8 (gate size)", nx: 32, ny: 16, nz: 8 },
      { label: "16 × 8 × 4 (quick)", nx: 16, ny: 8, nz: 4 },
    ],
    defaultVolfrac: 0.3,
    note: "Both bottom ends clamped, top mid-span loaded downward. The supports are four feet, not two walls.",
  },
  {
    id: "l-bracket",
    label: "L-bracket (H2)",
    build: lBracket3D,
    grids: [
      { label: "32 × 32 × 16 (gate size)", nx: 32, ny: 32, nz: 16 },
      { label: "16 × 16 × 8 (quick)", nx: 16, ny: 16, nz: 8 },
    ],
    defaultVolfrac: 0.3,
    volumeNote: "of the L-shaped material region (75% of the block)",
    note: "Top-right plan quadrant is prescribed void, so the part is an L. Clamped at x = 0, loaded on the short arm's free end.",
    mask: lBracketMask,
  },
  {
    id: "torsion-block",
    label: "Torsion block (H3)",
    build: (nx, ny, nz, volfrac) => torsionBlock3D(nx, ny, nz, volfrac),
    grids: [
      { label: "32 × 16 × 16 (gate size)", nx: 32, ny: 16, nz: 16 },
      { label: "16 × 8 × 8 (quick)", nx: 16, ny: 8, nz: 8 },
    ],
    defaultVolfrac: 0.3,
    note: "Clamped at x = 0, pure unit torque about x at x = L. Zero net force, so it is a twist, not a bend.",
  },
  {
    id: "mounting-plate",
    label: "Mounting plate (H4)",
    build: (nx, ny, nz, volfrac) => mountingPlate3D(nx, ny, nz, volfrac),
    grids: [
      { label: "32 × 32 × 8 (gate size)", nx: 32, ny: 32, nz: 8 },
      { label: "16 × 16 × 4 (quick)", nx: 16, ny: 16, nz: 4 },
    ],
    defaultVolfrac: 0.3,
    note: "Four disjoint corner patches clamped, centre of the top face loaded. Tests a support layout that is not a single wall.",
  },
];

export function problemById(id: string): ProblemSpec {
  return PROBLEMS.find((p) => p.id === id) ?? PROBLEMS[0]!;
}

/** Index of the smallest registered grid — the CPU fallback's only choice. */
export function quickGridIndex(spec: ProblemSpec): number {
  let best = 0;
  let bestCount = Infinity;
  for (const [index, grid] of spec.grids.entries()) {
    const count = grid.nx * grid.ny * grid.nz;
    if (count < bestCount) {
      best = index;
      bestCount = count;
    }
  }
  return best;
}

/** The grid the registry recommends for this problem, for a small device. */
export function quickGrid(spec: ProblemSpec): ProblemGrid {
  return spec.grids[quickGridIndex(spec)]!;
}
