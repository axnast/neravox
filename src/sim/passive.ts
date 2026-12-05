/**
 * Passive regions: elements whose density is prescribed rather than optimised.
 *
 * The mask is applied to the *physical* field, after filtering and projection,
 * so a prescribed solid element is exactly 1 and a prescribed void element is
 * exactly 0 even at the boundary of the passive zone. Applying it only to the
 * design variable would let the filter smear the prescription, which is not what
 * "passive" means for manufacturing constraints.
 *
 *   mask[e] =  1  forced solid
 *   mask[e] = -1  forced void
 *   mask[e] =  0  designable
 */

export type PassiveMask = Int8Array;

/** Physical values for the three mask states. */
export const PASSIVE_SOLID = 1;
export const PASSIVE_VOID = -1;

export function makePassiveMask(n: number): PassiveMask {
  return new Int8Array(n);
}

/** Counts elements by state. */
export function passiveCounts(mask: PassiveMask): { solid: number; void: number; free: number } {
  let solid = 0;
  let empty = 0;
  for (let e = 0; e < mask.length; e++) {
    if (mask[e] === PASSIVE_SOLID) solid++;
    else if (mask[e] === PASSIVE_VOID) empty++;
  }
  return { solid, void: empty, free: mask.length - solid - empty };
}

/**
 * A passive prescription is feasible only if the prescribed volume can meet the
 * target: the forced-solid fraction cannot exceed `volfrac`, and the forced-void
 * fraction cannot exceed `1 - volfrac`.
 */
export function checkPassiveVolume(mask: PassiveMask, volfrac: number): void {
  const { solid, void: empty } = passiveCounts(mask);
  const n = mask.length;
  if (solid / n > volfrac + 1e-12) {
    throw new Error(
      `passive solid fraction ${(solid / n).toFixed(4)} exceeds volume target ${volfrac}`,
    );
  }
  if (empty / n > 1 - volfrac + 1e-12) {
    throw new Error(
      `passive void fraction ${(empty / n).toFixed(4)} exceeds available volume ${1 - volfrac}`,
    );
  }
}

/** Clamps the physical field in place and returns it. */
export function applyPassive(field: Float64Array, mask: PassiveMask): Float64Array {
  if (field.length !== mask.length) throw new Error("passive mask and field lengths differ");
  for (let e = 0; e < mask.length; e++) {
    const m = mask[e]!;
    if (m === PASSIVE_SOLID) field[e] = 1;
    else if (m === PASSIVE_VOID) field[e] = 0;
  }
  return field;
}

/** Clamps the design variable in place, so the filter starts from the mask too. */
export function applyPassiveDesign(x: Float64Array, mask: PassiveMask): Float64Array {
  if (x.length !== mask.length) throw new Error("passive mask and design lengths differ");
  for (let e = 0; e < mask.length; e++) {
    const m = mask[e]!;
    if (m === PASSIVE_SOLID) x[e] = 1;
    else if (m === PASSIVE_VOID) x[e] = 0;
  }
  return x;
}
