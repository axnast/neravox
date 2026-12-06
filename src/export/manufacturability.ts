/**
 * Slicer-independent manufacturability checks for an extracted surface mesh.
 *
 * This is the software pre-check for G6.5: it cannot replace a physical print,
 * but it reports the geometric properties a slicer would react to - floating
 * shells, holes (genus), thin triangles and unsupported overhang area - from the
 * same watertight STL that is downloaded.
 *
 * All lengths are in mesh units (the STL is written in the problem's world
 * units); angles are in degrees.
 */

import type { SurfaceMesh } from "./marchingTets.ts";

export type Vec3 = readonly [number, number, number];

export interface OverhangReport {
  /** Build direction, pointing away from the build plate. */
  direction: Vec3;
  label: string;
  /** Triangle area whose outward normal is within `thresholdDeg` of straight down. */
  overhangArea: number;
  /** `overhangArea / surfaceArea`. */
  areaFraction: number;
}

export interface ManufacturabilityReport {
  vertexCount: number;
  triangleCount: number;
  bounds: { min: Vec3; max: Vec3; size: Vec3 };
  surfaceArea: number;
  /** Connected shells by shared edges. More than one means loose islands. */
  componentCount: number;
  /** Triangle count of each shell, largest first. */
  componentTriangles: number[];
  /** `V - E + F` over the referenced vertices. */
  eulerCharacteristic: number;
  /** Total genus, only when the mesh is closed and manifold (else `null`). */
  genus: number | null;
  boundaryEdges: number;
  nonManifoldEdges: number;
  /** Shortest triangle edge - mesh resolution, not a feature-size measure. */
  minEdgeLength: number;
  /** Shortest triangle altitude - likewise a discretization bound. */
  minTriangleAltitude: number;
  overhangs: OverhangReport[];
}

export interface ManufacturabilityOptions {
  /** A face needs support when its normal is within this angle of straight down. */
  overhangThresholdDeg?: number;
  /** Build directions to report. Defaults to the six signed axes. */
  buildDirections?: { direction: Vec3; label: string }[];
}

const AXES: { direction: Vec3; label: string }[] = [
  { direction: [0, 0, 1], label: "+z" },
  { direction: [0, 0, -1], label: "-z" },
  { direction: [1, 0, 0], label: "+x" },
  { direction: [-1, 0, 0], label: "-x" },
  { direction: [0, 1, 0], label: "+y" },
  { direction: [0, -1, 0], label: "-y" },
];

/**
 * Analyzes one closed surface mesh. Runs in O(triangles) time and memory:
 * one pass for edges, areas and normals, a union-find over the edge map for the
 * shells.
 */
export function analyzeManufacturability(
  mesh: SurfaceMesh,
  options: ManufacturabilityOptions = {},
): ManufacturabilityReport {
  const threshold = Math.cos(((options.overhangThresholdDeg ?? 45) * Math.PI) / 180);
  const directions = options.buildDirections ?? AXES;
  const { positions, indices, vertexCount, triangleCount } = mesh;

  const empty: ManufacturabilityReport = {
    vertexCount,
    triangleCount,
    bounds: { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] },
    surfaceArea: 0,
    componentCount: 0,
    componentTriangles: [],
    eulerCharacteristic: 0,
    genus: null,
    boundaryEdges: 0,
    nonManifoldEdges: 0,
    minEdgeLength: 0,
    minTriangleAltitude: 0,
    overhangs: directions.map(({ direction, label }) => ({
      direction,
      label,
      overhangArea: 0,
      areaFraction: 0,
    })),
  };
  if (triangleCount === 0 || vertexCount === 0) return empty;

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertexCount; v++) {
    for (let a = 0; a < 3; a++) {
      const value = positions[3 * v + a]!;
      if (value < min[a]!) min[a] = value;
      if (value > max[a]!) max[a] = value;
    }
  }

  // Edge key -> number of triangle uses (and the first triangle, for shells).
  const edgeUses = new Map<number, number>();
  const edgeFirst = new Map<number, number>();
  const parent = new Int32Array(triangleCount);
  for (let t = 0; t < triangleCount; t++) parent[t] = t;
  const find = (start: number): number => {
    let root = start;
    while (parent[root] !== root) root = parent[root]!;
    let node = start;
    while (parent[node] !== root) {
      const next = parent[node]!;
      parent[node] = root;
      node = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  let surfaceArea = 0;
  let minEdgeLength = Infinity;
  let minTriangleAltitude = Infinity;
  const overhangArea = directions.map(() => 0);

  for (let t = 0; t < triangleCount; t++) {
    const ia = indices[3 * t]!;
    const ib = indices[3 * t + 1]!;
    const ic = indices[3 * t + 2]!;
    const ax = positions[3 * ia]!;
    const ay = positions[3 * ia + 1]!;
    const az = positions[3 * ia + 2]!;
    const bx = positions[3 * ib]!;
    const by = positions[3 * ib + 1]!;
    const bz = positions[3 * ib + 2]!;
    const cx = positions[3 * ic]!;
    const cy = positions[3 * ic + 1]!;
    const cz = positions[3 * ic + 2]!;

    // Edges: count uses and record the first triangle for the shell union.
    const tri = [ia, ib, ic];
    for (let e = 0; e < 3; e++) {
      const u = tri[e]!;
      const v = tri[(e + 1) % 3]!;
      const lo = Math.min(u, v);
      const hi = Math.max(u, v);
      const key = lo * vertexCount + hi;
      edgeUses.set(key, (edgeUses.get(key) ?? 0) + 1);
      const first = edgeFirst.get(key);
      if (first === undefined) edgeFirst.set(key, t);
      else union(t, first);

      const dx = positions[3 * u]! - positions[3 * v]!;
      const dy = positions[3 * u + 1]! - positions[3 * v + 1]!;
      const dz = positions[3 * u + 2]! - positions[3 * v + 2]!;
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (length < minEdgeLength) minEdgeLength = length;
    }

    // Cross product gives twice the area and the outward normal direction.
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const wx = cx - ax;
    const wy = cy - ay;
    const wz = cz - az;
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const twiceArea = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (twiceArea === 0) continue;
    const area = twiceArea / 2;
    surfaceArea += area;

    const longest = Math.max(
      Math.hypot(bx - ax, by - ay, bz - az),
      Math.hypot(cx - bx, cy - by, cz - bz),
      Math.hypot(ax - cx, ay - cy, az - cz),
    );
    if (longest > 0) {
      const altitude = twiceArea / longest;
      if (altitude < minTriangleAltitude) minTriangleAltitude = altitude;
    }

    // Outward normal, then overhang: n . up < -cos(threshold).
    const inv = 1 / twiceArea;
    const dot = (d: Vec3): number => nx * inv * d[0] + ny * inv * d[1] + nz * inv * d[2];
    for (let k = 0; k < directions.length; k++) {
      if (dot(directions[k]!.direction) < -threshold) overhangArea[k]! += area;
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const uses of edgeUses.values()) {
    if (uses === 1) boundaryEdges++;
    else if (uses > 2) nonManifoldEdges++;
  }

  const roots = new Map<number, number>();
  for (let t = 0; t < triangleCount; t++) {
    const root = find(t);
    roots.set(root, (roots.get(root) ?? 0) + 1);
  }
  const componentTriangles = [...roots.values()].sort((a, b) => b - a);
  const componentCount = componentTriangles.length;

  const referenced = new Uint8Array(vertexCount);
  for (let i = 0; i < indices.length; i++) referenced[indices[i]!] = 1;
  let vertexTotal = 0;
  for (let v = 0; v < vertexCount; v++) if (referenced[v]) vertexTotal++;

  const eulerCharacteristic = vertexTotal - edgeUses.size + triangleCount;
  const closed = boundaryEdges === 0 && nonManifoldEdges === 0;
  const genusValue = (2 * componentCount - eulerCharacteristic) / 2;
  const genus = closed && Number.isInteger(genusValue) && genusValue >= 0 ? genusValue : null;

  return {
    vertexCount,
    triangleCount,
    bounds: {
      min: [min[0], min[1], min[2]],
      max: [max[0], max[1], max[2]],
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
    surfaceArea,
    componentCount,
    componentTriangles,
    eulerCharacteristic,
    genus,
    boundaryEdges,
    nonManifoldEdges,
    minEdgeLength: Number.isFinite(minEdgeLength) ? minEdgeLength : 0,
    minTriangleAltitude: Number.isFinite(minTriangleAltitude) ? minTriangleAltitude : 0,
    overhangs: directions.map(({ direction, label }, k) => ({
      direction,
      label,
      overhangArea: overhangArea[k]!,
      areaFraction: surfaceArea > 0 ? overhangArea[k]! / surfaceArea : 0,
    })),
  };
}
