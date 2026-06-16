// Detects game events by diffing successive leaderboard/game polls and plays a
// voice clip for each:
//   - a player joins            → "Play with us"
//   - a player discloses a digit → "Watch this"
//   - the game starts (REG→PLAY) → "Scramble scramble"
//   - a player crosses below the disclosure threshold → "Are you still playing"
//   - a player is eliminated (sniped) → "Amazing shot" then "Ack I'm dead"
// No sound is played for the first (baseline) snapshot, nor once the game ends.

import { useEffect, useRef } from "react";
import type { GameInfo, LeaderboardEntry } from "../lib/api";
import { sounds } from "../lib/sounds";

interface Snapshot {
  players: Map<string, { disclosed: number; status: string }>;
  /** Live disclosure threshold (nibbles) at this poll. */
  threshold: number;
  playStarted: boolean;
  gameEnded: boolean;
}

/**
 * Live threshold: the backend-computed `threshold` when present, else derive it
 * the way the contract does — `min(floor((now - start) / epoch) * growth, 63)`.
 */
function currentThreshold(game: GameInfo | null): number {
  if (!game) return 0;
  if (game.threshold != null) return game.threshold;
  if (game.play_started === false) return 0;
  const { start_timestamp, epoch_duration_seconds, threshold_growth_per_epoch } = game;
  if (!start_timestamp || !epoch_duration_seconds || !threshold_growth_per_epoch) return 0;
  const now = Date.now() / 1000;
  if (now <= start_timestamp) return 0;
  const epoch = Math.floor((now - start_timestamp) / epoch_duration_seconds);
  return Math.min(epoch * threshold_growth_per_epoch, 63);
}

function snapshot(players: LeaderboardEntry[], game: GameInfo | null): Snapshot {
  const map = new Map<string, { disclosed: number; status: string }>();
  for (const p of players) map.set(p.player_id, { disclosed: p.disclosed_count, status: p.status });
  return {
    players: map,
    threshold: currentThreshold(game),
    playStarted: game?.play_started ?? false,
    gameEnded: game?.game_ended ?? false,
  };
}

export function useGameSounds(players: LeaderboardEntry[], game: GameInfo | null): void {
  const prev = useRef<Snapshot | null>(null);
  useEffect(() => {
    const cur = snapshot(players, game);
    const p = prev.current;
    prev.current = cur;
    if (!p) return; // baseline — establish state silently, no sound

    // Once the round ends, stay quiet (suppress the end-of-round status churn).
    if (cur.gameEnded) return;

    if (!p.playStarted && cur.playStarted) sounds.gameStart();

    let newPlayer = false;
    let disclosed = false;
    let sniped = false;
    let wentBelow = false;
    for (const [id, c] of cur.players) {
      const before = p.players.get(id);
      if (!before) {
        newPlayer = true; // a freshly joined player — no threshold taunt yet
        continue;
      }
      if (c.disclosed > before.disclosed) disclosed = true;
      if (before.status === "active" && c.status === "eliminated") sniped = true;
      // Crossed from compliant (at/above threshold) to below it, while still
      // active. Threshold can rise between polls, so compare each side to its
      // own snapshot's threshold.
      if (c.status === "active") {
        const wasBelow = before.disclosed < p.threshold;
        const isBelow = c.disclosed < cur.threshold;
        if (!wasBelow && isBelow) wentBelow = true;
      }
    }

    if (newPlayer) sounds.playerJoin();
    if (disclosed) sounds.disclose();
    if (wentBelow) sounds.belowThreshold();
    if (sniped) sounds.snipeKill();
  }, [players, game]);
}
