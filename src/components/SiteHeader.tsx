// Top-of-page site chrome.
//
// Row 1: the "Hexposed" brand (left) + wallet connect/disconnect (right).
// Row 2+: one line per OPEN round — round number, phase status, player count,
//         and (in play) the live threshold. Supports several concurrent rounds.
//
// Presentational only — App owns the wallet state via `useWallet()` so the
// "/" route gate can branch on it; this component just renders + dispatches.

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { abbrev } from "../lib/hex";
import { isMuted, setMuted } from "../lib/sounds";
import type { WalletConn } from "../hooks/useWallet";
import { LocalProvingToggle } from "./LocalProvingToggle";
import type { DinnerInfo } from "./LocalProvingToggle";
import type { LocalProvingStatus } from "../hooks/useLocalProving";

/** One open round's display state, computed by App from `/v1/factory` (or the
 * active-game fallback). */
export interface HeaderRound {
  roundNumber: number;
  /** `undefined` when the phase isn't known — rendered without a status badge. */
  phase?: "registration" | "play" | "ended";
  /** Registered count (REGISTRATION) / alive count (PLAY). */
  playerCount?: number;
  /** Total players who ever joined (alive + eliminated). Denominator of
   * "Players X/Y" in PLAY. */
  totalPlayers?: number;
  /** Live disclosure threshold; only shown in PLAY. */
  threshold?: number;
  /** Unix seconds at which the round ends, when known. */
  roundEndsAt?: number;
}

interface Props {
  /** Open rounds to display, one line each. Empty → "no open rounds". */
  rounds: HeaderRound[];
  /** Fractional unix seconds, ticking every 250 ms. Drives the round-end countdown. */
  nowSec: number;
  wallet: WalletConn;
  /** Detected local proving companion (dinner), or null. Drives the top-bar
   * "prove locally" toggle. */
  dinner: DinnerInfo | null;
  /** Local-proving lifecycle state (idle/detecting/ready/unavailable). */
  localProvingStatus: LocalProvingStatus;
  /** Start detection or turn local proving off. */
  onToggleLocalProving: () => void;
}

export function SiteHeader({
  rounds,
  nowSec,
  wallet,
  dinner,
  localProvingStatus,
  onToggleLocalProving,
}: Props) {
  const { address, busy, error, connect, disconnect } = wallet;
  const navigate = useNavigate();
  const [muted, setMutedState] = useState(isMuted());

  // Disconnecting from a round page returns the user to the rounds directory.
  const onDisconnect = async () => {
    await disconnect();
    navigate("/");
  };

  return (
    <div className="bg-panel border-b border-edge px-4 py-2 text-sm">
      {/* Row 1 — brand + wallet */}
      <div className="flex items-center">
        <Link
          to="/"
          className="text-ink font-semibold tracking-widest uppercase hover:text-accent transition-colors"
          title="Back to game"
        >
          Hexposed
        </Link>

        <div className="flex-1" />

        <button
          onClick={() => {
            const m = !muted;
            setMuted(m);
            setMutedState(m);
          }}
          title={muted ? "Sounds off — click to enable" : "Sounds on — click to mute"}
          aria-label={muted ? "Unmute sounds" : "Mute sounds"}
          className="mr-3 px-2 py-1 border border-edge text-muted hover:text-ink hover:border-muted rounded text-sm leading-none"
        >
          {muted ? "🔇" : "🔊"}
        </button>

        {/* App-wide "prove on my laptop" toggle. Sits next to the wallet
            controls. OFF by default; clicking probes for the dinner companion
            (the only point the browser asks for local-network access). */}
        <div className="mr-3">
          <LocalProvingToggle
            dinner={dinner}
            status={localProvingStatus}
            onToggle={onToggleLocalProving}
          />
        </div>

        {address ? (
          <div className="flex items-center gap-3">
            <span className="text-success text-xs uppercase tracking-widest">● Connected</span>
            <span className="font-mono text-xs text-muted" title={address}>
              {abbrev(address)}
            </span>
            <button
              onClick={() => void onDisconnect()}
              disabled={busy}
              className="px-3 py-1 border border-edge text-muted hover:text-ink hover:border-muted rounded text-xs uppercase tracking-widest disabled:opacity-50"
            >
              disconnect
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            {error && (
              <span className="text-danger text-xs font-mono max-w-xs text-right" title={error}>
                {error}
              </span>
            )}
            <button
              onClick={connect}
              disabled={busy}
              className="px-4 py-1 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded text-xs uppercase tracking-widest disabled:opacity-50"
            >
              {busy ? "connecting…" : "connect"}
            </button>
          </div>
        )}
      </div>

      {/* Row 2+ — one line per open round */}
      <div className="mt-1.5 space-y-1">
        {rounds.length === 0 ? (
          <span className="text-muted text-xs italic">no open rounds</span>
        ) : (
          rounds.map((r) => <RoundLine key={r.roundNumber} round={r} nowSec={nowSec} />)
        )}
      </div>
    </div>
  );
}

function RoundLine({ round, nowSec }: { round: HeaderRound; nowSec: number }) {
  const { roundNumber, phase, playerCount, totalPlayers, threshold, roundEndsAt } = round;
  const secsToRoundEnd =
    roundEndsAt !== undefined ? Math.max(0, Math.ceil(roundEndsAt - nowSec)) : null;

  return (
    <div className="flex items-center gap-6 text-sm">
      <Link
        to={`/${roundNumber}`}
        className="flex items-center gap-2 group"
        title={`Go to round ${roundNumber}`}
      >
        <span className="text-muted text-xs uppercase tracking-widest group-hover:text-accent">
          Round
        </span>
        <span className="font-mono text-ink tabular-nums group-hover:text-accent underline underline-offset-2 decoration-edge group-hover:decoration-accent">
          {roundNumber}
        </span>
      </Link>

      {phase === "registration" ? (
        <span className="text-accent text-xs uppercase tracking-widest font-semibold">
          ● Registration
        </span>
      ) : phase === "play" ? (
        <span className="text-success text-xs uppercase tracking-widest font-semibold">
          ● Game live now
        </span>
      ) : phase === "ended" ? (
        <span className="text-muted text-xs uppercase tracking-widest">● Ended</span>
      ) : null}

      <div className="flex items-center gap-2">
        <span className="text-muted text-xs uppercase tracking-widest">
          {phase === "registration" ? "Registered" : "Players"}
        </span>
        <span className="font-mono text-ink tabular-nums">
          {playerCount === undefined
            ? "—"
            : phase === "play" && totalPlayers !== undefined
              ? `${playerCount}/${totalPlayers}`
              : playerCount}
        </span>
      </div>

      {phase !== "registration" && (
        <div className="flex items-center gap-2">
          <span className="text-muted text-xs uppercase tracking-widest">Threshold</span>
          <span className="font-mono text-ink tabular-nums">
            {threshold !== undefined ? threshold : "—"}
          </span>
        </div>
      )}

      {secsToRoundEnd !== null && (
        <div className="flex items-center gap-2">
          <span className="text-muted text-xs uppercase tracking-widest">Ends in</span>
          <span className="font-mono text-ink tabular-nums">{fmtMMSS(secsToRoundEnd)}</span>
        </div>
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
