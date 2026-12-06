export const RENDER_QUEUE = 'render';
export const CLEANUP_QUEUE = 'cleanup';

/** Redis key holding the moving average of render durations, in ms. */
export const AVERAGE_DURATION_KEY = 'templater:render:avg-ms';
/** Used for ETAs until real renders have been measured. */
export const DEFAULT_DURATION_MS = 2000;
