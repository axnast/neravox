/** Topology and volume checks for an extracted triangle mesh. */

import type { SurfaceMesh } from "./marchingTets.ts";

export interface MeshStats {
  vertexCount: number;
  triangleCount: number;
  /** Edges used by exactly one triangle. A closed mesh has zero. */
  boundaryEdges: number;
  /** Edges used by more than two triangles. */
  nonManifoldEdges: number;
  /** Duplicated triangles (same three vertices), which break edge counts. */
  duplicateTriangles: number;
  /** Divergence-theorem volume; positive when the winding is outward. */
  volume: number;
}

export function meshStats(mesh: SurfaceMesh): MeshStats {
  const { positions, indices, triangleCount, vertexCount } = mesh;
  const edges = new Map<number, number>();
  const seen = new Set<string>();
  let duplicateTriangles = 0;

  for (let t = 0; t < triangleCount; t++) {
    const tri = [indices[3 * t]!, indices[3 * t + 1]!, indices[3 * t + 2]!];
    const key = [...tri].sort((a, b) => a - b).join(",");
    if (seen.has(key)) duplicateTriangles++;
    else seen.add(key);
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      const edgeKey = a < b ? a * vertexCount + b : b * vertexCount + a;
      edges.set(edgeKey, (edges.get(edgeKey) ?? 0) + 1);
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) boundaryEdges++;
    else if (count > 2) nonManifoldEdges++;
  }

  let volume = 0;
  for (let t = 0; t < triangleCount; t++) {
    const a = indices[3 * t]!;
    const b = indices[3 * t + 1]!;
    const c = indices[3 * t + 2]!;
    const ax = positions[3 * a]!;
    const ay = positions[3 * a + 1]!;
    const az = positions[3 * a + 2]!;
    const bx = positions[3 * b]!;
    const by = positions[3 * b + 1]!;
    const bz = positions[3 * b + 2]!;
    const cx = positions[3 * c]!;
    const cy = positions[3 * c + 1]!;
    const cz = positions[3 * c + 2]!;
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }

  return {
    vertexCount,
    triangleCount,
    boundaryEdges,
    nonManifoldEdges,
    duplicateTriangles,
    volume,
  };
}

/** Human-readable reasons a mesh fails the G5.5 topology gate. */
export function watertightProblems(mesh: SurfaceMesh): string[] {
  const stats = meshStats(mesh);
  const problems: string[] = [];
  if (stats.triangleCount === 0) problems.push("no triangles");
  if (stats.boundaryEdges > 0) problems.push(`${stats.boundaryEdges} boundary edges`);
  if (stats.nonManifoldEdges > 0) problems.push(`${stats.nonManifoldEdges} non-manifold edges`);
  if (stats.duplicateTriangles > 0)
    problems.push(`${stats.duplicateTriangles} duplicate triangles`);
  if (!(stats.volume > 0)) problems.push(`non-positive volume ${stats.volume}`);
  return problems;
}
