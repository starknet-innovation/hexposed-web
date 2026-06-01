// Shared mapping from a factory round to its display state (phase + live
// threshold), used by the rounds-index cards and the top bar.

import type { FactoryRound } from "./api";

export type RoundPhase = "registration" | "play" | "ended";

export interface RoundDisplay {
  roundNumber: number;
  /** `undefined` when the backend doesn't report `play_started` (mock). */
  phase?: RoundPhase;
  gameEnded: boolean;
  /** Registered count (REGISTRATION) / alive count (PLAY). */
  playerCount?: number;
  /** Total players who ever joined (alive + eliminated). */
  totalPlayers?: number;
  /** Live disclosure threshold; only meaningful in PLAY. */
  threshold?: number;
}

/** Derive a round's display state. `nowSec` drives the live threshold so it
 * ticks without a backend round-trip. */
export function roundDisplay(r: FactoryRound, nowSec: number): RoundDisplay {
  const phase: RoundPhase | undefined = r.game_ended
    ? "ended"
    : r.play_started === false
      ? "registration"
      : r.play_started
        ? "play"
        : undefined;

  let threshold: number | undefined;
  if (r.play_started && r.start_timestamp && r.epoch_duration_seconds) {
    const epoch = Math.max(
      0,
      Math.floor((nowSec - r.start_timestamp) / r.epoch_duration_seconds),
    );
    threshold = Math.min(epoch * (r.threshold_growth_per_epoch ?? 0), 63);
  } else if (r.play_started === false) {
    threshold = 0;
  }

  return {
    roundNumber: r.round_number,
    phase,
    gameEnded: r.game_ended === true,
    playerCount: r.active_player_count,
    totalPlayers: r.total_players,
    threshold,
  };
}
