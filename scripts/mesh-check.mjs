#!/usr/bin/env node
/**
 * G2.10: the same physical cantilever at two resolutions, with h halved and
 * the filter radius kept at 1.5 in physical units. Twenty design iterations
 * each; a Jacobi-PCG solve at the fine grid takes about two minutes.
 */
import { cantilever3D } from "../src/fem/problems/cantilever.ts";
import { optimize3d } from "../src/fem/simp3d.ts";

const coarse = optimize3d(cantilever3D(16, 8, 8, 0.3, 1), { maxIterations: 20 });
const fine = optimize3d(cantilever3D(32, 16, 16, 0.3, 0.5), { maxIterations: 20 });
const relative = Math.abs(coarse.compliance - fine.compliance) / coarse.compliance;

console.log(`coarse 16x8x8 h=1    : c=${coarse.compliance.toFixed(6)} in ${coarse.ms} ms`);
console.log(`fine   32x16x16 h=0.5: c=${fine.compliance.toFixed(6)} in ${fine.ms} ms`);
console.log(`relative difference: ${(relative * 100).toFixed(3)}% (gate < 5%)`);
process.exitCode = relative < 0.05 ? 0 : 1;
