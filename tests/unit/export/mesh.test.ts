import { describe, expect, it } from "vitest";
import { extractSurface } from "../../../src/export/marchingTets.ts";
import { meshStats, watertightProblems } from "../../../src/export/meshStats.ts";
import { parseBinaryStl, toBinaryStl } from "../../../src/export/stl.ts";

function sphereField(n: number, radius: number, h = 1): Float64Array {
  const field = new Float64Array(n * n * n);
  const c = ((n - 1) / 2) * h;
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const dx = i * h - c;
        const dy = j * h - c;
        const dz = k * h - c;
        field[i + n * (j + n * k)] = radius - Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
    }
  }
  return field;
}

describe("marching tetrahedra", () => {
  it("extracts a closed, outward-oriented sphere", () => {
    const n = 24;
    const radius = 7;
    const mesh = extractSurface(sphereField(n, radius), { nx: n, ny: n, nz: n }, 1, 0, -10);
    const stats = meshStats(mesh);
    expect(stats.triangleCount).toBeGreaterThan(0);
    expect(watertightProblems(mesh)).toEqual([]);
    const exact = (4 / 3) * Math.PI * radius ** 3;
    expect(Math.abs(stats.volume / exact - 1)).toBeLessThan(0.05);
  });

  it("closes a design that touches the domain boundary", () => {
    // half the domain solid: the surface is open before padding, closed after
    const n = 10;
    const field = new Float64Array(n * n * n);
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          field[i + n * (j + n * k)] = i < n / 2 ? 1 : 0;
        }
      }
    }
    const mesh = extractSurface(field, { nx: n, ny: n, nz: n }, 1, 0.5);
    expect(watertightProblems(mesh)).toEqual([]);
    const stats = meshStats(mesh);
    // the extracted block is about half the domain
    expect(Math.abs(stats.volume / (n * n * n * 0.5) - 1)).toBeLessThan(0.1);
  });

  it("emits nothing for a uniformly empty field", () => {
    const mesh = extractSurface(new Float64Array(8), { nx: 2, ny: 2, nz: 2 }, 1, 0.5);
    expect(mesh.triangleCount).toBe(0);
  });

  it("round-trips through binary STL and keeps its topology", () => {
    const n = 16;
    const mesh = extractSurface(sphereField(n, 5), { nx: n, ny: n, nz: n }, 1, 0, -10);
    const bytes = toBinaryStl(mesh);
    expect(bytes.length).toBe(80 + 4 + 50 * mesh.triangleCount);
    const parsed = parseBinaryStl(bytes);
    expect(parsed.triangleCount).toBe(mesh.triangleCount);
    expect(watertightProblems(parsed)).toEqual([]);
    const before = meshStats(mesh);
    const after = meshStats(parsed);
    // f32 coordinates only shift the volume, never the edge counts
    expect(after.volume).toBeCloseTo(before.volume, 2);
    expect(after.boundaryEdges).toBe(0);
  });

  it("scales the exported geometry without changing its topology", () => {
    const n = 16;
    const mesh = extractSurface(sphereField(n, 5), { nx: n, ny: n, nz: n }, 1, 0, -10);
    const unit = meshStats(parseBinaryStl(toBinaryStl(mesh)));
    const scaled = parseBinaryStl(toBinaryStl(mesh, undefined, 25.4));
    expect(scaled.triangleCount).toBe(mesh.triangleCount);
    expect(watertightProblems(scaled)).toEqual([]);
    const after = meshStats(scaled);
    // Volume scales with the cube of the length scale.
    expect(after.volume / unit.volume).toBeCloseTo(25.4 ** 3, 0);
    expect(after.boundaryEdges).toBe(0);
  });
});
