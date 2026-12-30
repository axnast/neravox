import { describe, expect, it } from "vitest";
import { cantilever3D } from "../../../src/fem/problems/cantilever.ts";
import { optimize3d } from "../../../src/fem/simp3d.ts";
import { AbortError } from "../../../src/core/abort.ts";

describe("cancellation", () => {
  it("stops the CPU optimizer after the iteration that aborted", () => {
    const problem = cantilever3D(8, 4, 4, 0.3);
    const controller = new AbortController();
    let iterations = 0;
    let caught: unknown;
    try {
      optimize3d(problem, {
        maxIterations: 50,
        signal: controller.signal,
        onIteration: () => {
          iterations++;
          if (iterations === 2) controller.abort();
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AbortError);
    expect((caught as Error).name).toBe("AbortError");
    // The abort is polled at the top of the loop, so the iteration that
    // requested it still completed.
    expect(iterations).toBe(2);
  });

  it("throws before doing any work when the signal is already aborted", () => {
    const problem = cantilever3D(8, 4, 4, 0.3);
    const controller = new AbortController();
    controller.abort();
    expect(() => optimize3d(problem, { maxIterations: 50, signal: controller.signal })).toThrow(
      AbortError,
    );
  });

  it("runs to completion when the signal never aborts", () => {
    const problem = cantilever3D(8, 4, 4, 0.3);
    const controller = new AbortController();
    const result = optimize3d(problem, { maxIterations: 3, signal: controller.signal });
    expect(result.history).toHaveLength(3);
  });
});
