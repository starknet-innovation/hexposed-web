// Detects game events by diffing successive leaderboard/game polls and plays a
// sound for each: register, disclose, snipe (elimination), leaderboard overtake,
// game start, game end. No sound is played for the first (baseline) snapshot.

import { useEffect, useRef } from "react";
import type { GameInfo, LeaderboardEntry } from "../lib/api";
import { sounds } from "../lib/sounds";

interface Snapshot {
  players: Map<string, { disclosed_count: number; status: string }>;
  /** Active players' ids ordered by live_score desc (what the leaderboard shows). */
  activeOrder: string[];
  playStarted: boolean;
  gameEnded: boolean;
}

function snapshot(players: LeaderboardEntry[], game: GameInfo | null): Snapshot {
  const map = new Map<string, { disclosed_count: number; status: string }>();
  for (const p of players) map.set(p.player_id, { disclosed_count: p.disclosed_count, status: p.status });
  const activeOrder = players
    .filter((p) => p.status === "active")
    .slice()
    .sort((a, b) => {
      const av = BigInt(a.live_score);
      const bv = BigInt(b.live_score);
      return av < bv ? 1 : av > bv ? -1 : 0;
    })
    .map((p) => p.player_id);
  return {
    players: map,
    activeOrder,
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

    // Game lifecycle. End takes precedence and suppresses the rest.
    if (!p.gameEnded && cur.gameEnded) {
      sounds.gameEnd();
      return;
    }
    if (!p.playStarted && cur.playStarted) sounds.gameStart();

    let newPlayer = false;
    let disclosed = false;
    let eliminated = false;
    for (const [id, c] of cur.players) {
      const before = p.players.get(id);
      if (!before) {
        newPlayer = true;
        continue;
      }
      if (c.disclosed_count > before.disclosed_count) disclosed = true;
      if (before.status === "active" && c.status === "eliminated") eliminated = true;
    }
    if (newPlayer) sounds.register();
    if (disclosed) sounds.disclose();
    if (eliminated) sounds.snipe();

    // Overtake: the relative order of players active in BOTH snapshots changed.
    // Only while the game is in play, and only when no add/disclose/elimination
    // already explains a reshuffle (those have their own sounds) — so this fires
    // on a "pure" rank flip from score accrual.
    if (cur.playStarted && !newPlayer && !disclosed && !eliminated) {
      const prevActive = new Set(p.activeOrder);
      const curActive = new Set(cur.activeOrder);
      const before = p.activeOrder.filter((id) => curActive.has(id)).join(",");
      const after = cur.activeOrder.filter((id) => prevActive.has(id)).join(",");
      if (before !== after) sounds.overtake();
    }
  }, [players, game]);
}
