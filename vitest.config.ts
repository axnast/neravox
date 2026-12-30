import { defineConfig } from "vitest/config";

/**
 * Three suites, one config.
 *
 * `fast` is everything that finishes in under a minute; `mg` is the multigrid
 * convergence work, which is ~6 minutes on its own because it measures a real
 * V-cycle factor rather than asserting a shape. `npm test` still runs both, so
 * CI and `npm run check` keep their meaning; `npm run test:fast` is the loop you
 * use while editing.
 *
 * `cov` is the coverage run. It deliberately excludes the timing-sensitive
 * tests (golden trajectories and the throughput floor): v8 instrumentation
 * slows the JS enough that their wall-clock assertions fail, and they test
 * correctness of frozen data rather than lines of code. Coverage thresholds are
 * set only on the pure, deterministic modules (`src/core`, `src/sim`,
 * `src/export`); `src/gpu` needs a real WebGPU device for almost every path, so
 * it is measured and reported, never gated.
 */
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "fast",
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "bench/**",
            "reference/**",
            "tests/unit/multigrid/**",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "mg",
          include: ["tests/unit/multigrid/**/*.test.ts"],
          // A V-cycle factor measurement is minutes, not milliseconds.
          testTimeout: 900_000,
          hookTimeout: 900_000,
        },
      },
      {
        extends: true,
        test: {
          name: "cov",
          include: ["tests/unit/**/*.test.ts"],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "bench/**",
            "reference/**",
            "tests/unit/multigrid/**",
            "tests/unit/throughput.test.ts",
          ],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text", "html"],
      reportsDirectory: "coverage",
      include: ["src/core/**", "src/sim/**", "src/export/**", "src/fem/**", "src/solver/**"],
      thresholds: {
        // Measured 2026-12-30 on the `cov` project: core 100/94/100/100,
        // sim 89.5/89.0/89.7/93.8, export 95.6/79.6/100/98.3. Thresholds sit
        // just below those numbers so they catch a regression, not normal
        // branch noise; raise them only with a new measurement.
        "src/core/**": { lines: 95, functions: 95, branches: 90, statements: 95 },
        "src/sim/**": { lines: 88, functions: 85, branches: 85, statements: 85 },
        "src/export/**": { lines: 95, functions: 95, branches: 75, statements: 90 },
      },
    },
  },
});
