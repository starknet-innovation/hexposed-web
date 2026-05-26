// Client-side live-score computation, mirroring the contract's compute_score
// (= stored + disclosed_count² × k × elapsed). Lets us tick the points counter
// every animation frame without re-polling the backend.

export interface ScoreInputs {
  stored: bigint;
  count: number;
  k: bigint;
  lastUpdateTs: number; // unix seconds
  isActive: boolean;
}

export function liveScore(s: ScoreInputs, nowSec: number): bigint {
  if (!s.isActive) return s.stored;
  const elapsed = BigInt(Math.max(0, Math.floor(nowSec - s.lastUpdateTs)));
  const c = BigInt(s.count);
  return s.stored + c * c * s.k * elapsed;
}

/** Points-per-second at the current state (= count² × k). */
export function pointRate(count: number, k: bigint): bigint {
  const c = BigInt(count);
  return c * c * k;
}

/** Convert per-second rate to per-minute (× 60). */
export function ratePerMin(count: number, k: bigint): bigint {
  return pointRate(count, k) * 60n;
}
