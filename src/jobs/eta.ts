/**
 * Seconds until a job is done. `ahead` jobs wait before it and `capacity`
 * renders run at once, so it starts after floor(ahead / capacity) rounds.
 */
export function etaSeconds(opts: {
  ahead: number;
  capacity: number;
  averageMs: number;
}): number {
  const capacity = Math.max(1, opts.capacity);
  const rounds = Math.floor(opts.ahead / capacity) + 1;
  return Math.max(1, Math.ceil((rounds * opts.averageMs) / 1000));
}

/** Seconds left for a job that started `elapsedMs` ago. */
export function remainingSeconds(averageMs: number, elapsedMs: number): number {
  return Math.max(1, Math.ceil((averageMs - elapsedMs) / 1000));
}

/** Exponential moving average, weighting the newest sample by `alpha`. */
export function movingAverage(
  previous: number | null,
  sample: number,
  alpha = 0.2,
): number {
  return previous === null ? sample : previous + alpha * (sample - previous);
}
