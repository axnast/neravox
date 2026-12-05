/**
 * 3D mounting plate: a thin plate bolted at four corners, loaded in the centre.
 *
 * Held-out problem H4 in `docs/gates/milestone-6.md`. No bolt holes are carved
 * (the mesh has no hole primitive); each corner is approximated by fixing a
 * 3x3 node patch on the bottom face k=0.
 */

import { E_MIN } from "../../core/constants.ts";
import { buildMesh } from "../../core/mesh.ts";
import { nodeIndex } from "../../core/grid.ts";
import type { Problem3D } from "./cantilever.ts";

/** The 3x3 plan-node patch at a corner, clamped on k=0. */
export function mountingPlateSupports(nx: number, ny: number): Array<[number, number]> {
  const corner = (n: number): number[] => (n === 0 ? [0, 1, 2] : [n - 2, n - 1, n]);
  const out: Array<[number, number]> = [];
  for (const i of corner(0)) for (const j of corner(0)) out.push([i, j]);
  for (const i of corner(nx)) for (const j of corner(0)) out.push([i, j]);
  for (const i of corner(0)) for (const j of corner(ny)) out.push([i, j]);
  for (const i of corner(nx)) for (const j of corner(ny)) out.push([i, j]);
  return out;
}

export function mountingPlate3D(nx = 32, ny = 32, nz = 8, volfrac = 0.3, h = 1): Problem3D {
  const grid = { nx, ny, nz };
  const mesh = buildMesh(grid);
  const fixed = new Uint8Array(mesh.nDof);
  const loads = new Float64Array(mesh.nDof);

  // Supports: four 3x3 node patches on the bottom face k=0.
  for (const [i, j] of mountingPlateSupports(nx, ny)) {
    const n = nodeIndex(grid, i, j, 0);
    fixed[3 * n] = 1;
    fixed[3 * n + 1] = 1;
    fixed[3 * n + 2] = 1;
  }

  // Load: -z, total 1, on a 3x3 node patch at the plate centre, top face k=nz.
  const ci = Math.floor(nx / 2);
  const cj = Math.floor(ny / 2);
  const nodes: number[] = [];
  for (let i = ci - 1; i <= ci + 1; i++) {
    for (let j = cj - 1; j <= cj + 1; j++) nodes.push(nodeIndex(grid, i, j, nz));
  }
  const perNode = -1 / nodes.length;
  for (const n of nodes) loads[3 * n + 2] = perNode;

  return {
    name: `mounting-plate-${nx}x${ny}x${nz}`,
    mesh,
    grid,
    h,
    volfrac,
    penal: 3,
    rmin: 1.5 / h,
    Emin: E_MIN,
    nu: 0.3,
    fixed,
    loads,
  };
}
