// Public landing page shown at "/" before a wallet is connected. Renders the
// site SiteHeader (no AdminBar) above, this body in the middle. Once the
// wallet is connected, App swaps this for the game grid.

import { useMemo } from "react";
import type { GameInfo, LeaderboardEntry } from "../lib/api";
import { fmtNum } from "../lib/hex";

interface Props {
  game: GameInfo | null;
  players: LeaderboardEntry[];
  /** Fractional unix seconds, ticking from App (drives the live countdown). */
  nowSec: number;
  /** Wallet connect handler — same one used by SiteHeader. */
  onConnect: () => void;
  /** True while a connect/disconnect is in flight (disables the button). */
  busy: boolean;
}

export function Landing({ game, players, nowSec, onConnect, busy }: Props) {
  const stats = useMemo(() => deriveStats(game, players), [game, players]);
  const secsToRise = game?.next_threshold_at
    ? Math.max(0, Math.ceil(game.next_threshold_at - nowSec))
    : null;

  return (
    <main className="h-full overflow-auto px-6 py-12 flex justify-center">
      <div className="w-full max-w-2xl space-y-10">
        <header className="space-y-3">
          <h1 className="text-ink text-4xl font-semibold tracking-widest uppercase">
            Hexposed
          </h1>
          <p className="text-muted leading-relaxed">
            An on-chain game of measured exposure. Every player joins anonymously
            inside a large roster; they earn points by gradually disclosing
            digits of their address — the more you reveal, the faster you score.
            The catch: every revealed digit shrinks your anonymity set, and once
            anyone else can pin you down they can snipe you out of the game.
            Survive long enough, score the most, and win.
          </p>
        </header>

        <section className="bg-panel border border-edge rounded p-6 space-y-4">
          <h2 className="text-ink text-sm uppercase tracking-widest">
            Current game
          </h2>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
            <Stat label="Status" value={stats.statusLabel} />
            <Stat label="Active players" value={`${stats.activeCount}`} />
            <Stat
              label="Anonymity set"
              value={stats.rosterSize !== null ? fmtNum(stats.rosterSize) : "—"}
            />
            <Stat
              label="Threshold"
              value={
                stats.threshold !== null
                  ? `${stats.threshold}${
                      secsToRise !== null && !stats.gameEnded
                        ? ` → ${stats.threshold + 1} in ${fmtCountdown(secsToRise)}`
                        : ""
                    }`
                  : "—"
              }
            />
            {stats.gameEnded && stats.winnerLabel && (
              <Stat label="Winner" value={stats.winnerLabel} />
            )}
          </div>
        </section>

        <section className="space-y-3">
          <p className="text-muted text-sm">
            Connect a Starknet wallet to play.
          </p>
          <button
            onClick={onConnect}
            disabled={busy}
            className="px-8 py-3 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded font-medium uppercase tracking-widest text-base disabled:opacity-50"
          >
            {busy ? "connecting…" : "Connect wallet"}
          </button>
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-muted text-xs uppercase tracking-widest">{label}</span>
      <span className="text-ink font-mono tabular-nums">{value}</span>
    </div>
  );
}

interface DerivedStats {
  statusLabel: string;
  gameEnded: boolean;
  activeCount: number;
  rosterSize: number | null;
  threshold: number | null;
  winnerLabel: string | null;
}

function deriveStats(game: GameInfo | null, players: LeaderboardEntry[]): DerivedStats {
  const gameEnded = game?.game_ended === true;
  const activeCount = game?.active_player_count ?? players.filter((p) => p.status === "active").length;
  const rosterSize = game?.roster_size ?? null;
  const threshold = game?.threshold ?? null;
  let winnerLabel: string | null = null;
  if (gameEnded && game?.winner && game.winner !== "0x0") {
    winnerLabel = `${game.winner.slice(0, 10)}…${game.winner.slice(-4)}`;
  }
  return {
    statusLabel: gameEnded ? "Game finished" : "Live",
    gameEnded,
    activeCount,
    rosterSize,
    threshold,
    winnerLabel,
  };
}

/** "1:23" countdown from a seconds-remaining integer. Same format as PlayerInfo. */
function fmtCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
