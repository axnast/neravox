/** Binary STL writer and reader, for the G5.5 round-trip check. */

import type { SurfaceMesh } from "./marchingTets.ts";

const HEADER_BYTES = 80;
const TRIANGLE_BYTES = 50;

/** Writes a binary STL. Normals are computed per triangle, not averaged. */
export function toBinaryStl(
  mesh: SurfaceMesh,
  header = "Neravox topology optimization",
  scale = 1,
): Uint8Array {
  const bytes = new Uint8Array(HEADER_BYTES + 4 + TRIANGLE_BYTES * mesh.triangleCount);
  const view = new DataView(bytes.buffer);
  const text = new TextEncoder().encode(header.slice(0, HEADER_BYTES - 1));
  bytes.set(text.subarray(0, HEADER_BYTES - 1), 0);
  view.setUint32(HEADER_BYTES, mesh.triangleCount, true);

  let offset = HEADER_BYTES + 4;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = mesh.indices[3 * t]!;
    const b = mesh.indices[3 * t + 1]!;
    const c = mesh.indices[3 * t + 2]!;
    const ax = mesh.positions[3 * a]! * scale;
    const ay = mesh.positions[3 * a + 1]! * scale;
    const az = mesh.positions[3 * a + 2]! * scale;
    const bx = mesh.positions[3 * b]! * scale;
    const by = mesh.positions[3 * b + 1]! * scale;
    const bz = mesh.positions[3 * b + 2]! * scale;
    const cx = mesh.positions[3 * c]! * scale;
    const cy = mesh.positions[3 * c + 1]! * scale;
    const cz = mesh.positions[3 * c + 2]! * scale;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);
    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);
    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);
    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);
    view.setUint16(offset + 48, 0, true);
    offset += TRIANGLE_BYTES;
  }
  return bytes;
}

/**
 * Parses a binary STL into indexed geometry. Coincident vertices are merged
 * with an exact-coordinate key, which is what makes the topology checks
 * meaningful on a re-parsed file: STL itself stores unindexed triangles.
 */
export function parseBinaryStl(bytes: Uint8Array): SurfaceMesh {
  if (bytes.length < HEADER_BYTES + 4) throw new Error("STL is shorter than its header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangleCount = view.getUint32(HEADER_BYTES, true);
  const expected = HEADER_BYTES + 4 + TRIANGLE_BYTES * triangleCount;
  if (bytes.length < expected) {
    throw new Error(`STL declares ${triangleCount} triangles but is ${bytes.length} bytes`);
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const vertexOf = new Map<string, number>();
  const vertex = (x: number, y: number, z: number): number => {
    const key = `${x},${y},${z}`;
    const existing = vertexOf.get(key);
    if (existing !== undefined) return existing;
    const index = positions.length / 3;
    positions.push(x, y, z);
    vertexOf.set(key, index);
    return index;
  };

  let offset = HEADER_BYTES + 4;
  for (let t = 0; t < triangleCount; t++) {
    for (let v = 0; v < 3; v++) {
      const base = offset + 12 + 12 * v;
      indices.push(
        vertex(
          view.getFloat32(base, true),
          view.getFloat32(base + 4, true),
          view.getFloat32(base + 8, true),
        ),
      );
    }
    offset += TRIANGLE_BYTES;
  }

  return {
    positions: Float64Array.from(positions),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount,
  };
}
