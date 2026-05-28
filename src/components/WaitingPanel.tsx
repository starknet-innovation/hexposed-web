// Shown at "/" after a successful registration, while we wait for the
// registered round to start. Same shell as Landing / RegisterPanel for
// visual continuity.

import { abbrev } from "../lib/hex";

interface Props {
  /** Round they're registered for. */
  registeredRound: number;
  /** Derived address (the round-specific secret identity). */
  derivedAddress: string;
  /** Underlying wallet address that signed the registration. */
  walletAddress: string;
  /** Seconds until the registered round starts. `null` if unknown. */
  secondsUntilStart: number | null;
  /** V0: how many wallets have joined this round on-chain so far. */
  activePlayerCount?: number;
  /** V0: gateway-accepted tx hash for the on-chain join, when available. */
  joinTxHash?: string;
}

export function WaitingPanel({
  registeredRound,
  derivedAddress,
  walletAddress,
  secondsUntilStart,
  activePlayerCount,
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
            Game starts in{" "}
            <span className="text-ink font-mono tabular-nums">
              {secondsUntilStart !== null ? fmtCountdown(secondsUntilStart) : "—"}
            </span>
            .
          </p>
        </header>

        <section className="bg-panel border border-edge rounded p-6 space-y-3">
          <h2 className="text-ink text-sm uppercase tracking-widest">Your round identity</h2>
          <dl className="text-sm space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">Wallet</dt>
              <dd className="text-ink font-mono text-xs" title={walletAddress}>
                {abbrev(walletAddress)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted text-xs uppercase tracking-widest">Round-secret address</dt>
              <dd className="text-ink font-mono text-xs" title={derivedAddress}>
                {abbrev(derivedAddress)}
              </dd>
            </div>
          </dl>
          <p className="text-muted text-xs italic mt-2">
            Your round-secret address is the value the other players will be trying to identify.
            It was derived deterministically from the signature your wallet just produced.
          </p>
        </section>

        {(activePlayerCount !== undefined || joinTxHash) && (
          <section className="bg-panel border border-edge rounded p-6 space-y-3">
            <h2 className="text-ink text-sm uppercase tracking-widest">On-chain status</h2>
            <dl className="text-sm space-y-2">
              {activePlayerCount !== undefined && (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted text-xs uppercase tracking-widest">
                    Players already joined this round
                  </dt>
                  <dd className="text-ink font-mono tabular-nums">{activePlayerCount}</dd>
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
          </section>
        )}
      </div>
    </main>
  );
}

/** "1:23" countdown from a seconds-remaining integer. */
function fmtCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
