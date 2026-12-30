/**
 * Passive-region presets: the manufacturing constraints the app offers.
 *
 * A preset is a pure function of the grid, so the UI can describe it with the
 * exact fractions before a run starts and the solver gets the same mask the
 * description promised. Presets are deliberately coarse (whole element layers);
 * a paint editor is out of scope for 0.3.0 and would need its own gate.
 *
 * The clamp layer is the one that matters for the shipped cantilever: the wall
 * at `x = 0` carries the support, so an optimizer that is free to punch holes in
 * it returns a design whose compliance no longer describes the mounted part.
 */

import { elementIndex, type Grid } from "../core/grid.ts";
import { makePassiveMask, PASSIVE_SOLID, PASSIVE_VOID, type PassiveMask } from "./passive.ts";

export type PassivePresetId = "none" | "clamp" | "clamp-base" | "clamp-tip-void";

export interface PassivePreset {
  id: PassivePresetId;
  label: string;
  /** One line the UI shows under the selector. */
  description: string;
}

export const PASSIVE_PRESETS: readonly PassivePreset[] = [
  {
    id: "none",
    label: "None",
    description: "Every element is designable.",
  },
  {
    id: "clamp",
    label: "Solid clamp layer",
    description: "Forces the x = 0 layer solid: the mounted wall stays fully dense.",
  },
  {
    id: "clamp-base",
    label: "Solid clamp + base",
    description: "Also forces the z = 0 layer solid, so the part sits on the build plate.",
  },
  {
    id: "clamp-tip-void",
    label: "Solid clamp, clear tip",
    description: "Forces the clamp solid and the x = L layer void.",
  },
];

/**
 * Builds the mask for a preset. Returns `undefined` for `none` so the caller can
 * skip the passive path entirely rather than carry an all-zero mask.
 */
export function passivePreset(id: PassivePresetId, grid: Grid): PassiveMask | undefined {
  if (id === "none") return undefined;
  const mask = makePassiveMask(grid.nx * grid.ny * grid.nz);
  for (let k = 0; k < grid.nz; k++) {
    for (let j = 0; j < grid.ny; j++) {
      mask[elementIndex(grid, 0, j, k)] = PASSIVE_SOLID;
    }
  }
  if (id === "clamp-base") {
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) mask[elementIndex(grid, i, j, 0)] = PASSIVE_SOLID;
    }
  }
  if (id === "clamp-tip-void") {
    for (let k = 0; k < grid.nz; k++) {
      for (let j = 0; j < grid.ny; j++) {
        mask[elementIndex(grid, grid.nx - 1, j, k)] = PASSIVE_VOID;
      }
    }
  }
  return mask;
}

/** Fraction of elements in each passive state, for the pre-run description. */
export function presetFractions(mask: PassiveMask | undefined): { solid: number; void: number } {
  if (!mask) return { solid: 0, void: 0 };
  let solid = 0;
  let empty = 0;
  for (let e = 0; e < mask.length; e++) {
    if (mask[e] === PASSIVE_SOLID) solid++;
    else if (mask[e] === PASSIVE_VOID) empty++;
  }
  return { solid: solid / mask.length, void: empty / mask.length };
}
