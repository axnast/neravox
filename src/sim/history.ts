export interface IterationRecord {
  iteration: number;
  compliance: number;
  volume: number;
  change: number;
  lambda: number;
  bisections: number;
}

export interface Trajectory {
  problem: string;
  iterations: number;
  series: IterationRecord[];
  density: Float64Array;
  converged: boolean;
}
