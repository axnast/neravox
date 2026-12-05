import { describe, expect, it } from "vitest";
import { hex8Ke } from "../../src/core/hex8.ts";
import { buildMesh } from "../../src/core/mesh.ts";
import { ElementScatterOperator } from "../../src/fem/cpu/elementScatter.ts";

describe("single-core throughput (G2.9)", () => {
  it("sustains at least 50M element-stiffness MACs/s on 32^3", () => {
    const grid = { nx: 32, ny: 32, nz: 32 };
    const mesh = buildMesh(grid);
    const op = new ElementScatterOperator(mesh, hex8Ke(), new Uint8Array(mesh.nDof));
    const u = new Float64Array(mesh.nDof).fill(0.1);
    const out = new Float64Array(mesh.nDof);
    op.apply(u, out); // warm up JIT
    const start = performance.now();
    const repeats = 3;
    for (let i = 0; i < repeats; i++) op.apply(u, out);
    const seconds = (performance.now() - start) / 1000 / repeats;
    const macs = mesh.nElem * 24 * 24;
    const rate = macs / seconds;
    console.log(
      `throughput: ${(rate / 1e6).toFixed(1)}M MACs/s (${(seconds * 1000).toFixed(1)} ms/matvec)`,
    );
    expect(rate).toBeGreaterThan(50e6);
  }, 30_000);
});
