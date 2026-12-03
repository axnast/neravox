export interface IterationRecord {
  iteration: number;
  compliance: number;
  volume: number;
  change: number;
  lambda: number;
  bisections: number;
  /** β of the projection used for this iteration, when projecting. */
  beta?: number;
}

export interface Trajectory {
  problem: string;
  iterations: number;
  series: IterationRecord[];
  density: Float64Array;
  converged: boolean;
}
