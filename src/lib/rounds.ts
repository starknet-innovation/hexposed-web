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

/** The fields needed to decide the join window — a subset shared by
 * `FactoryRound` and `GameInfo`. */
export interface JoinWindowFields {
  game_ended?: boolean;
  play_started?: boolean;
  start_timestamp?: number;
  epoch_duration_seconds?: number;
  threshold_growth_per_epoch?: number;
}

/** Whether a round is still accepting joins. On-chain, the join window is open
 * only while the disclosure threshold is 0 — i.e. the REGISTRATION phase and
 * the FIRST epoch of PLAY. Once the threshold rises above 0, an on-chain join
 * reverts ("Join window closed"), so the UI must stop inviting registration.
 *
 * `play_started === undefined` (mock mode) is treated as open so the mock UX is
 * unchanged; an ended round is always closed. */
export function joinWindowOpen(r: JoinWindowFields, nowSec: number): boolean {
  if (r.game_ended) return false;
  if (r.play_started !== true) return true; // REGISTRATION, or mock (undefined)
  // PLAY: joinable only while the live threshold is still 0.
  if (!r.start_timestamp || !r.epoch_duration_seconds) return true; // no timing — don't block
  const epochs = Math.max(0, Math.floor((nowSec - r.start_timestamp) / r.epoch_duration_seconds));
  const threshold = Math.min(epochs * (r.threshold_growth_per_epoch ?? 0), 63);
  return threshold === 0;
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
