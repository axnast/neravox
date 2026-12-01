/**
 * Plane-stress Q4 element for the 88-line reference.
 *
 * The closed form below is the same expression as the published listing,
 * evaluated in the same order. `quad4KeGauss` is an independent 2x2 Gauss
 * quadrature used only as a test oracle.
 */

import { NU } from "../../core/constants.ts";

const A11 = [
  [12, 3, -6, -3],
  [3, 12, 3, 0],
  [-6, 3, 12, -3],
  [-3, 0, -3, 12],
];
const A12 = [
  [-6, -3, 0, 3],
  [-3, -6, -3, -6],
  [0, -3, -6, 3],
  [3, -6, 3, -6],
];
const B11 = [
  [-4, 3, -2, 9],
  [3, -4, -9, 4],
  [-2, -9, -4, -3],
  [9, 4, -3, -4],
];
const B12 = [
  [2, -3, 4, -9],
  [-3, 2, 9, -2],
  [4, 9, 2, 3],
  [-9, -2, 3, 2],
];

/** The 8x8 element matrix, row-major. Local DOFs are (ux,uy) per node. */
export function quad4Ke(nu: number = NU): Float64Array {
  const m = new Float64Array(64);
  const s = 1 / (1 - nu * nu) / 24;
  // The listing's [A11 A12; A12' A11] splits the eight DOFs into two groups of
  // four, each group holding (ux,uy) for two nodes. It is NOT a split into
  // "all ux, then all uy". Each 4x4 block is itself interleaved.
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const sameBlock = i < 4 === j < 4;
      const base = sameBlock ? A11 : A12;
      const shear = sameBlock ? B11 : B12;
      const ib = i % 4;
      const jb = j % 4;
      m[i * 8 + j] = s * (base[ib]![jb]! + nu * shear[ib]![jb]!);
    }
  }
  return m;
}

/** Independent 2x2 Gauss quadrature oracle. Must equal `quad4Ke` to ~1e-14. */
export function quad4KeGauss(nu: number = NU): Float64Array {
  const d = new Float64Array(9);
  const inv = 1 / (1 - nu * nu);
  d[0] = inv;
  d[1] = inv * nu;
  d[3] = inv * nu;
  d[4] = inv;
  d[8] = inv * ((1 - nu) / 2);

  const signs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const ke = new Float64Array(64);

  for (const xi of gp) {
    for (const eta of gp) {
      const dxi = signs.map(([s, t]) => (s * (1 + t! * eta)) / 4);
      const deta = signs.map(([s, t]) => (t! * (1 + s! * xi)) / 4);
      const b = new Float64Array(24);
      for (let a = 0; a < 4; a++) {
        b[0 * 8 + 2 * a] = dxi[a]!;
        b[1 * 8 + 2 * a + 1] = deta[a]!;
        b[2 * 8 + 2 * a] = deta[a]!;
        b[2 * 8 + 2 * a + 1] = dxi[a]!;
      }
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          if (d[r * 3 + c] === 0) continue;
          for (let i = 0; i < 8; i++) {
            const bi = b[r * 8 + i]!;
            if (bi === 0) continue;
            for (let j = 0; j < 8; j++) {
              ke[i * 8 + j] = ke[i * 8 + j]! + bi * d[r * 3 + c]! * b[c * 8 + j]!;
            }
          }
        }
      }
    }
  }
  return ke;
}

/** `ce_e = sum_a (sum_b KE[a,b] u_b) u_a`, matching the listing's expression. */
export function elementEnergy(ke: Float64Array, ue: ArrayLike<number>): number {
  let ce = 0;
  for (let a = 0; a < 8; a++) {
    let row = 0;
    for (let b = 0; b < 8; b++) row += ke[a * 8 + b]! * ue[b]!;
    ce += row * ue[a]!;
  }
  return ce;
}
