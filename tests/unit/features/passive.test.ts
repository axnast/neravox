import { describe, expect, it } from "vitest";
import {
  applyPassive,
  applyPassiveDesign,
  checkPassiveVolume,
  makePassiveMask,
  passiveCounts,
} from "../../../src/sim/passive.ts";

describe("passive regions", () => {
  const mask = Int8Array.from([1, -1, 0, 0, 1, -1]);

  it("pins the physical field exactly", () => {
    const field = Float64Array.from([0.31, 0.62, 0.11, 0.87, 0.44, 0.29]);
    const before = Array.from(field);
    applyPassive(field, mask);
    expect(field[0]).toBe(1);
    expect(field[1]).toBe(0);
    expect(field[4]).toBe(1);
    expect(field[5]).toBe(0);
    // designable elements are untouched bit-for-bit
    for (const e of [2, 3]) expect(field[e]).toBe(before[e]!);
  });

  it("pins the design variable exactly", () => {
    const x = Float64Array.from([0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
    applyPassiveDesign(x, mask);
    expect(Array.from(x)).toEqual([1, 0, 0.4, 0.4, 1, 0]);
  });

  it("counts the states", () => {
    expect(passiveCounts(makePassiveMask(5))).toEqual({ solid: 0, void: 0, free: 5 });
    const counts = passiveCounts(mask);
    expect(counts.solid).toBe(2);
    expect(counts.void).toBe(2);
    expect(counts.free).toBe(2);
  });

  it("rejects an infeasible prescription", () => {
    const heavy = new Int8Array(10).fill(1);
    expect(() => checkPassiveVolume(heavy, 0.3)).toThrow(/solid fraction/);
    const empty = new Int8Array(10).fill(-1);
    expect(() => checkPassiveVolume(empty, 0.9)).toThrow(/void fraction/);
    const ok = new Int8Array(10);
    ok[0] = 1;
    ok[1] = 1;
    expect(() => checkPassiveVolume(ok, 0.3)).not.toThrow();
  });
});
