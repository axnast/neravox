import { describe, expect, it } from "vitest";
import { mbb } from "../../src/labs/twoD/mesh2d.ts";
import { run2d } from "../../src/labs/twoD/run2d.ts";

/**
 * G1.1's chaos probe. Running the same solver with every global reduction in
 * reverse order measures how much a 1-ULP perturbation is amplified after 200
 * iterations. The measured r_200 is what sets the late-iteration gate, rather
 * than an assumption about cross-language bit parity.
 */
describe("chaos probe", () => {
  it("measures trajectory sensitivity to summation order", () => {
    const forward = run2d(mbb({ ft: 2 }), { maxIterations: 500 });
    const reverse = run2d(mbb({ ft: 2 }), { maxIterations: 500, reverse: true });
    expect(forward.iterations).toBe(reverse.iterations);

    const n = Math.min(200, forward.series.length);
    let r200 = 0;
    for (let i = 0; i < n; i++) {
      const a = forward.series[i]!.compliance;
      const b = reverse.series[i]!.compliance;
      if (i === n - 1) r200 = Math.abs(a - b) / Math.abs(a);
    }
    console.log(`chaos: r_200 = ${r200.toExponential(3)} over ${n} iterations`);
    expect(r200).toBeLessThan(1e-6);
  }, 30_000);
});
