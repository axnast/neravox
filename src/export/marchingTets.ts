/**
 * Isosurface extraction by marching tetrahedra.
 *
 * Each element is a lattice sample; the surface is defined on the lattice of
 * element centres, so the mesh resolution equals the element size. Every cube
 * of eight samples is split into six tetrahedra with a fixed diagonal, which is
 * consistent across neighbouring cubes, so the resulting mesh is watertight
 * (every edge is shared by exactly two triangles) as long as the field is
 * padded with void at the domain boundary.
 *
 * Marching tetrahedra is used instead of marching cubes because its case table
 * has 16 entries and can be verified, whereas the 256-entry cube table cannot
 * be reviewed line by line. The cost is roughly twice as many triangles.
 */

import type { Grid } from "../core/grid.ts";

export interface SurfaceMesh {
  /** xyz per vertex, in world units. */
  positions: Float64Array;
  /** Triangle indices, three per triangle, counter-clockwise outward. */
  indices: Uint32Array;
  /** Number of vertices and triangles, for convenience. */
  vertexCount: number;
  triangleCount: number;
}

const TETS = [
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
  [0, 5, 1, 6],
] as const;

const CORNER = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
] as const;

/**
 * Extracts the iso-surface `field = iso` from a per-element density field.
 *
 * The field is padded with a layer of `padValue`, which must lie on the void
 * side of `iso`; 0 is correct for densities with a 0.5 iso-level. The padding
 * closes the surface of a design that touches the domain boundary, and it is
 * placed half a cell outside the first element so the interpolated surface
 * lands exactly on the domain boundary.
 */
export function extractSurface(
  field: Float64Array,
  grid: Grid,
  h: number,
  iso = 0.5,
  padValue = 0,
): SurfaceMesh {
  const { nx, ny, nz } = grid;
  if (field.length !== nx * ny * nz) throw new Error("field and grid size differ");

  const px = nx + 2;
  const py = ny + 2;
  const pz = nz + 2;
  const padded = new Float64Array(px * py * pz).fill(padValue);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        padded[i + 1 + px * (j + 1 + py * (k + 1))] = field[i + nx * (j + ny * k)]!;
      }
    }
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const vertexOf = new Map<number, number>();
  const np = padded.length;

  const point = (p: number, q: number, r: number): number => p + px * (q + py * r);

  const vertexOnEdge = (a: number, b: number): number => {
    const key = a < b ? a * np + b : b * np + a;
    const existing = vertexOf.get(key);
    if (existing !== undefined) return existing;
    const va = padded[a]!;
    const vb = padded[b]!;
    const t = (iso - va) / (vb - va);
    const ax = a % px;
    const ay = Math.floor(a / px) % py;
    const az = Math.floor(a / (px * py));
    const bx = b % px;
    const by = Math.floor(b / px) % py;
    const bz = Math.floor(b / (px * py));
    const x = (ax + t * (bx - ax) - 0.5) * h;
    const y = (ay + t * (by - ay) - 0.5) * h;
    const z = (az + t * (bz - az) - 0.5) * h;
    const index = positions.length / 3;
    positions.push(x, y, z);
    vertexOf.set(key, index);
    return index;
  };

  /** Emits a triangle whose normal points from the inside vertices to the outside. */
  const triangle = (
    a: number,
    b: number,
    c: number,
    insideX: number,
    insideY: number,
    insideZ: number,
    outsideX: number,
    outsideY: number,
    outsideZ: number,
  ): void => {
    const ax = positions[3 * a]!;
    const ay = positions[3 * a + 1]!;
    const az = positions[3 * a + 2]!;
    const ux = positions[3 * b]! - ax;
    const uy = positions[3 * b + 1]! - ay;
    const uz = positions[3 * b + 2]! - az;
    const vx = positions[3 * c]! - ax;
    const vy = positions[3 * c + 1]! - ay;
    const vz = positions[3 * c + 2]! - az;
    const nxv = uy * vz - uz * vy;
    const nyv = uz * vx - ux * vz;
    const nzv = ux * vy - uy * vx;
    const dx = outsideX - insideX;
    const dy = outsideY - insideY;
    const dz = outsideZ - insideZ;
    if (nxv * dx + nyv * dy + nzv * dz < 0) indices.push(a, c, b);
    else indices.push(a, b, c);
  };

  const centroid = (points: number[][]): [number, number, number] => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const p of points) {
      x += p[0]!;
      y += p[1]!;
      z += p[2]!;
    }
    const n = points.length || 1;
    return [x / n, y / n, z / n];
  };

  for (let r = 0; r < pz - 1; r++) {
    for (let q = 0; q < py - 1; q++) {
      for (let p = 0; p < px - 1; p++) {
        const cornerIndex: number[] = [];
        const cornerPos: number[][] = [];
        for (let c = 0; c < 8; c++) {
          const d = CORNER[c]!;
          const idx = point(p + d[0]!, q + d[1]!, r + d[2]!);
          cornerIndex.push(idx);
          cornerPos.push([(p + d[0]! - 0.5) * h, (q + d[1]! - 0.5) * h, (r + d[2]! - 0.5) * h]);
        }

        for (const tet of TETS) {
          const ids = tet.map((c) => cornerIndex[c]!);
          const pos = tet.map((c) => cornerPos[c]!);
          const values = ids.map((id) => padded[id]!);
          const inside: number[] = [];
          const outside: number[] = [];
          for (let c = 0; c < 4; c++) (values[c]! >= iso ? inside : outside).push(c);
          if (inside.length === 0 || inside.length === 4) continue;

          const [ix, iy, iz] = centroid(inside.map((c) => pos[c]!));
          const [ox, oy, oz] = centroid(outside.map((c) => pos[c]!));

          // Crossing edges are always between an inside and an outside vertex.
          const crossing = (i: number, o: number): number => vertexOnEdge(ids[i]!, ids[o]!);

          if (inside.length === 1) {
            const i0 = inside[0]!;
            const [o0, o1, o2] = outside;
            triangle(
              crossing(i0, o0!),
              crossing(i0, o1!),
              crossing(i0, o2!),
              ix,
              iy,
              iz,
              ox,
              oy,
              oz,
            );
          } else if (inside.length === 3) {
            const o0 = outside[0]!;
            const [i0, i1, i2] = inside as [number, number, number];
            triangle(crossing(i0, o0), crossing(i1, o0), crossing(i2, o0), ix, iy, iz, ox, oy, oz);
          } else {
            // Two inside, two outside: the four crossings form a quad. Order it
            // around the quad by grouping the edges per inside vertex.
            const [i0, i1] = inside as [number, number];
            const [o0, o1] = outside as [number, number];
            const q0 = crossing(i0, o0);
            const q1 = crossing(i0, o1);
            const q2 = crossing(i1, o1);
            const q3 = crossing(i1, o0);
            triangle(q0, q1, q2, ix, iy, iz, ox, oy, oz);
            triangle(q0, q2, q3, ix, iy, iz, ox, oy, oz);
          }
        }
      }
    }
  }

  // Flip the whole mesh if the winding came out inward.
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!;
    const b = indices[t + 1]!;
    const c = indices[t + 2]!;
    volume += signedTetraVolume(positions, a, b, c);
  }
  if (volume < 0) {
    for (let t = 0; t < indices.length; t += 3) {
      const tmp = indices[t + 1]!;
      indices[t + 1] = indices[t + 2]!;
      indices[t + 2] = tmp;
    }
  }

  return {
    positions: Float64Array.from(positions),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

function signedTetraVolume(positions: number[], a: number, b: number, c: number): number {
  const ax = positions[3 * a]!;
  const ay = positions[3 * a + 1]!;
  const az = positions[3 * a + 2]!;
  const bx = positions[3 * b]!;
  const by = positions[3 * b + 1]!;
  const bz = positions[3 * b + 2]!;
  const cx = positions[3 * c]!;
  const cy = positions[3 * c + 1]!;
  const cz = positions[3 * c + 2]!;
  return (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
}
