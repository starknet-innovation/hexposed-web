// Shown at "/" after a successful registration while the game is still in the
// REGISTRATION phase — the operator hasn't started play yet, so the player
// can't disclose. There is no countdown: the operator triggers the start at an
// arbitrary time. We surface the upcoming-game stats (how many are registered,
// the game parameters) and make the "disclosing is locked" state explicit.
// Same shell as Landing / RegisterPanel for visual continuity.

import { abbrev } from "../lib/hex";

interface Props {
  /** Round they're registered for. */
  registeredRound: number;
  /** Derived address (the round-specific secret identity). Optional for the
   * read-only on-chain case where this browser doesn't hold the secret. */
  derivedAddress?: string;
  /** Underlying wallet address that signed the registration. */
  walletAddress?: string;
  /** How many players have registered for this round so far. */
  registeredCount?: number;
  /** Upcoming game parameters, shown so a waiting player knows the rules. */
  epochDurationSeconds?: number;
  thresholdGrowthPerEpoch?: number;
  k?: string;
  /** V0: gateway-accepted tx hash for the on-chain join, when available. */
  joinTxHash?: string;
}

export function WaitingPanel({
  registeredRound,
  derivedAddress,
  walletAddress,
  registeredCount,
  epochDurationSeconds,
  thresholdGrowthPerEpoch,
  k,
  joinTxHash,
}: Props) {
  return (
    <main className="h-full overflow-auto px-6 py-12 flex justify-center">
      <div className="w-full max-w-2xl space-y-8">
        <header className="space-y-3">
          <h1 className="text-ink text-3xl font-semibold tracking-widest uppercase">
            You're registered for round{" "}
            <span className="text-accent">{registeredRound}</span>
          </h1>
          <p className="text-muted leading-relaxed">
            Registration is open. The game hasn't started yet —{" "}
            <span className="text-ink">disclosing is locked</span> until the
            operator begins play.
          </p>
        </header>

        {/* Waiting-for-operator banner — the explicit "you can't disclose yet". */}
        <section className="bg-accent/10 border border-accent/40 rounded p-4 flex items-start gap-3">
          <span className="text-accent text-lg leading-none mt-0.5">⏳</span>
          <p className="text-ink text-sm leading-relaxed">
            <span className="font-semibold">Waiting for the operator to start the game.</span>{" "}
            When they do, the threshold clock starts and you'll be able to
            disclose digits to earn points — and hunt other players.
          </p>
        </section>

        <section className="bg-panel border border-edge rounded p-6 space-y-3">
          <h2 className="text-ink text-sm uppercase tracking-widest">Upcoming game</h2>
          <dl className="text-sm space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">
                Players registered
              </dt>
              <dd className="text-ink font-mono tabular-nums text-base">
                {registeredCount ?? "—"}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">Epoch length</dt>
              <dd className="text-ink font-mono tabular-nums">
                {epochDurationSeconds !== undefined
                  ? fmtDuration(epochDurationSeconds)
                  : "—"}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">
                Threshold growth / epoch
              </dt>
              <dd className="text-ink font-mono tabular-nums">
                {thresholdGrowthPerEpoch ?? "—"}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">
                Points multiplier (k)
              </dt>
              <dd className="text-ink font-mono tabular-nums">{k ?? "—"}</dd>
            </div>
          </dl>
        </section>

        <section className="bg-panel border border-edge rounded p-6 space-y-3">
          <h2 className="text-ink text-sm uppercase tracking-widest">Your round identity</h2>
          <dl className="text-sm space-y-2">
            {walletAddress && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted text-xs uppercase tracking-widest">Wallet</dt>
                <dd className="text-ink font-mono text-xs" title={walletAddress}>
                  {abbrev(walletAddress)}
                </dd>
              </div>
            )}
            {derivedAddress && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted text-xs uppercase tracking-widest">
                  Round-secret address
                </dt>
                <dd className="text-ink font-mono text-xs" title={derivedAddress}>
                  {abbrev(derivedAddress)}
                </dd>
              </div>
            )}
            {joinTxHash && joinTxHash !== "0xmock" && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted text-xs uppercase tracking-widest">Your join tx</dt>
                <dd className="text-ink font-mono text-xs truncate max-w-xs" title={joinTxHash}>
                  {joinTxHash.slice(0, 10)}…{joinTxHash.slice(-6)}
                </dd>
              </div>
            )}
          </dl>
          {derivedAddress && (
            <p className="text-muted text-xs italic mt-2">
              Your round-secret address is the value the other players will be
              trying to identify once play begins. It was derived from the
              signature your wallet produced at registration.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

/** Human-friendly duration: "30 min", "1 h", "1 h 30 min", or "45 s". */
function fmtDuration(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}
