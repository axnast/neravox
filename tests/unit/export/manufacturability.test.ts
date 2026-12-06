import { describe, expect, it } from "vitest";
import type { SurfaceMesh } from "../../../src/export/marchingTets.ts";
import { analyzeManufacturability } from "../../../src/export/manufacturability.ts";

/** Unit cube, outward winding: 8 vertices, 12 triangles, area 6. */
function cube(offsetX = 0): SurfaceMesh {
  const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ];
  const positions = new Float64Array(corners.flatMap(([x, y, z]) => [x! + offsetX, y!, z!]));
  const indices = new Uint32Array([
    0,
    3,
    2,
    0,
    2,
    1, // -z
    4,
    5,
    6,
    4,
    6,
    7, // +z
    0,
    1,
    5,
    0,
    5,
    4, // -y
    3,
    7,
    6,
    3,
    6,
    2, // +y
    0,
    4,
    7,
    0,
    7,
    3, // -x
    1,
    2,
    6,
    1,
    6,
    5, // +x
  ]);
  return { positions, indices, vertexCount: 8, triangleCount: 12 };
}

function merge(...meshes: SurfaceMesh[]): SurfaceMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  let vertexBase = 0;
  for (const mesh of meshes) {
    positions.push(...mesh.positions);
    for (const index of mesh.indices) indices.push(index + vertexBase);
    vertexBase += mesh.vertexCount;
  }
  return {
    positions: Float64Array.from(positions),
    indices: Uint32Array.from(indices),
    vertexCount: vertexBase,
    triangleCount: indices.length / 3,
  };
}

function triangle(
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
): SurfaceMesh {
  return {
    positions: Float64Array.from([...a, ...b, ...c]),
    indices: new Uint32Array([0, 1, 2]),
    vertexCount: 3,
    triangleCount: 1,
  };
}

describe("manufacturability", () => {
  it("reports a closed cube as one genus-0 shell with known bounds", () => {
    const report = analyzeManufacturability(cube());
    expect(report.componentCount).toBe(1);
    expect(report.componentTriangles).toEqual([12]);
    expect(report.boundaryEdges).toBe(0);
    expect(report.nonManifoldEdges).toBe(0);
    expect(report.eulerCharacteristic).toBe(2);
    expect(report.genus).toBe(0);
    expect(report.surfaceArea).toBeCloseTo(6, 12);
    expect(report.bounds.min).toEqual([0, 0, 0]);
    expect(report.bounds.max).toEqual([1, 1, 1]);
    expect(report.bounds.size).toEqual([1, 1, 1]);
    expect(report.minEdgeLength).toBe(1);
    // A right isosceles face has altitude 1/sqrt(2) to its hypotenuse.
    expect(report.minTriangleAltitude).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it("counts disjoint shells as separate components", () => {
    const report = analyzeManufacturability(merge(cube(), cube(2)));
    expect(report.componentCount).toBe(2);
    expect(report.componentTriangles).toEqual([12, 12]);
    expect(report.genus).toBe(0);
    expect(report.bounds.size).toEqual([3, 1, 1]);
  });

  it("measures overhang against each build direction", () => {
    const report = analyzeManufacturability(cube());
    const up = report.overhangs.find((o) => o.label === "+z")!;
    // Only the bottom face (area 1 of 6) points straight down.
    expect(up.overhangArea).toBeCloseTo(1, 12);
    expect(up.areaFraction).toBeCloseTo(1 / 6, 12);
    const down = report.overhangs.find((o) => o.label === "-z")!;
    expect(down.overhangArea).toBeCloseTo(1, 12);
    // For a +z build the vertical walls are never overhang; for a horizontal
    // build direction the opposite wall is (the cube is symmetric).
    expect(report.overhangs.find((o) => o.label === "+x")!.overhangArea).toBeCloseTo(1, 12);
  });

  it("applies the threshold to a tilted face", () => {
    // Normal (1/2, 0, -sqrt(3)/2): 30 degrees from straight down.
    const tilted = triangle([0, 0, 0], [0, 1, 0], [Math.sqrt(3) / 2, 0, 0.5]);
    const loose = analyzeManufacturability(tilted, { overhangThresholdDeg: 45 });
    expect(loose.overhangs.find((o) => o.label === "+z")!.areaFraction).toBe(1);
    const strict = analyzeManufacturability(tilted, { overhangThresholdDeg: 20 });
    expect(strict.overhangs.find((o) => o.label === "+z")!.areaFraction).toBe(0);
  });

  it("does not claim a genus for an open mesh", () => {
    const report = analyzeManufacturability(triangle([0, 0, 0], [1, 0, 0], [0, 1, 0]));
    expect(report.boundaryEdges).toBe(3);
    expect(report.genus).toBeNull();
    expect(report.eulerCharacteristic).toBe(1);
  });

  it("handles an empty mesh", () => {
    const empty: SurfaceMesh = {
      positions: new Float64Array(),
      indices: new Uint32Array(),
      vertexCount: 0,
      triangleCount: 0,
    };
    const report = analyzeManufacturability(empty);
    expect(report.componentCount).toBe(0);
    expect(report.genus).toBeNull();
    expect(report.overhangs).toHaveLength(6);
    expect(report.overhangs.every((o) => o.areaFraction === 0)).toBe(true);
  });
});
