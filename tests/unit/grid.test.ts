import { describe, expect, it } from "vitest";
import { elementCount, elementIndex, nodeCount, nodeIndex } from "../../src/core/grid";

const g = { nx: 4, ny: 3, nz: 2 };

describe("grid indexing", () => {
  it("counts elements and nodes", () => {
    expect(elementCount(g)).toBe(24);
    expect(nodeCount(g)).toBe(60);
  });

  it("is x-fastest and bijective over elements", () => {
    const seen = new Set<number>();
    for (let k = 0; k < g.nz; k++)
      for (let j = 0; j < g.ny; j++)
        for (let i = 0; i < g.nx; i++) seen.add(elementIndex(g, i, j, k));
    expect(seen.size).toBe(elementCount(g));
    expect(elementIndex(g, 1, 0, 0)).toBe(1);
    expect(elementIndex(g, 0, 1, 0)).toBe(g.nx);
  });

  it("indexes the last node correctly", () => {
    expect(nodeIndex(g, g.nx, g.ny, g.nz)).toBe(nodeCount(g) - 1);
  });

  it("node lattice is one larger than the element grid on each axis", () => {
    expect(nodeCount(g)).toBe((g.nx + 1) * (g.ny + 1) * (g.nz + 1));
  });
});
