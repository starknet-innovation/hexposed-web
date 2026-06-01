// Top-of-page site chrome (separate from the mock-mode AdminBar).
//
// Left:  game name + the live threshold counter.
// Right: wallet connect / disconnect button driven by the `useWallet` hook
//        (see src/hooks/useWallet.ts) per the starknet-js skill doc
//        (https://github.com/keep-starknet-strange/starknet-agentic/tree/main/skills/starknet-js).
//
// Presentational only — App owns the wallet state via `useWallet()` so the
// "/" route gate can branch on it; this component just renders + dispatches.

import { Link } from "react-router-dom";
import { abbrev } from "../lib/hex";
import type { WalletConn } from "../hooks/useWallet";

interface Props {
  /** Current threshold value, mirrored next to the game name. `undefined` while the first poll is pending. */
  threshold?: number;
  /** 1-based round counter shown next to the brand. `undefined` while the first poll is pending. */
  roundNumber?: number;
  /** Unix seconds at which the current round auto-restarts. `undefined` while polls bootstrap. */
  roundEndsAt?: number;
  /** Fractional unix seconds, ticking every 250 ms. Drives the round-end countdown. */
  nowSec: number;
  /** Lifecycle phase. When `"registration"` we show a badge instead of the
   * threshold (which is meaningless until play starts). `undefined` in mock. */
  phase?: "registration" | "play" | "ended";
  wallet: WalletConn;
}

export function SiteHeader({ threshold, roundNumber, roundEndsAt, nowSec, phase, wallet }: Props) {
  const { address, busy, connect, disconnect } = wallet;
  const secsToRoundEnd =
    roundEndsAt !== undefined ? Math.max(0, Math.ceil(roundEndsAt - nowSec)) : null;

  return (
    <div className="bg-panel border-b border-edge px-4 py-2 flex items-center gap-6 text-sm">
      <Link
        to="/"
        className="text-ink font-semibold tracking-widest uppercase hover:text-accent transition-colors"
        title="Back to game"
      >
        Hexposed
      </Link>

      <div className="flex items-center gap-2">
        <span className="text-muted text-xs uppercase tracking-widest">Round</span>
        <span className="font-mono text-ink tabular-nums">
          {roundNumber !== undefined ? roundNumber : "—"}
        </span>
      </div>

      {phase === "registration" ? (
        <div className="flex items-center gap-2">
          <span className="text-accent text-xs uppercase tracking-widest font-semibold">
            ● Registration
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-muted text-xs uppercase tracking-widest">Threshold</span>
          <span className="font-mono text-ink tabular-nums">
            {threshold !== undefined ? threshold : "—"}
          </span>
        </div>
      )}

      {secsToRoundEnd !== null && (
        <div className="flex items-center gap-2">
          <span className="text-muted text-xs uppercase tracking-widest">Round ends in</span>
          <span className="font-mono text-ink tabular-nums">{fmtMMSS(secsToRoundEnd)}</span>
        </div>
      )}

      <div className="flex-1" />

      {address ? (
        <div className="flex items-center gap-3">
          <span className="text-success text-xs uppercase tracking-widest">● Connected</span>
          <span className="font-mono text-xs text-muted" title={address}>
            {abbrev(address)}
          </span>
          <button
            onClick={disconnect}
            disabled={busy}
            className="px-3 py-1 border border-edge text-muted hover:text-ink hover:border-muted rounded text-xs uppercase tracking-widest disabled:opacity-50"
          >
            disconnect
          </button>
        </div>
      ) : (
        <button
          onClick={connect}
          disabled={busy}
          className="px-4 py-1 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-50"
        >
          {busy ? "connecting…" : "connect"}
        </button>
      )}
    </div>
  );
}

/** "12:34" countdown from a seconds-remaining integer. */
function fmtMMSS(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
