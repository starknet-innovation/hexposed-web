// Shown at "/" when a wallet is connected but the user hasn't registered yet
// (or hasn't registered for the upcoming round). Mirrors Landing's layout so
// the visual rhythm doesn't jump when the panels swap.

interface Props {
  /** The round that is currently in progress (the one they can't join). */
  currentRound: number;
  /** The round they'd be registering for. In V0 this equals `currentRound`
   * because rounds don't auto-rotate (the FE registers for the current
   * round and the user lands on-chain immediately via /v1/join). */
  nextRound: number;
  /** Click handler for the Register button — signs the registration message. */
  onRegister: () => void;
  /** Disables the button while a signing OR on-chain join is in flight. */
  signing: boolean;
  /** True between the SNIP-12 sign succeeding and the relayer's /v1/join
   * returning a tx hash. Shifts button copy to "joining on-chain…". */
  joining?: boolean;
  /** True after /v1/join returns, while we wait for the join to show up
   * ACTIVE on-chain. We don't advance to the disclosure screen until then. */
  confirming?: boolean;
  /** The submitted join tx hash, shown during `confirming` so the user can
   * track it on a block explorer. */
  joinTxHash?: string;
  /** Abandon the current (e.g. never-confirming) registration and return to a
   * clean register state. Shown during `confirming`. */
  onCancel?: () => void;
  /** Last attempt's message: a sign/submit failure, or (during `confirming`)
   * an on-chain-confirmation timeout note. */
  error: string | null;
}

export function RegisterPanel({
  currentRound,
  nextRound,
  onRegister,
  signing,
  joining,
  confirming,
  joinTxHash,
  onCancel,
  error,
}: Props) {
  const busy = signing || joining || confirming;
  return (
    <main className="h-full overflow-auto px-6 py-12 flex justify-center">
      <div className="w-full max-w-2xl space-y-8">
        <header className="space-y-3">
          <h1 className="text-ink text-3xl font-semibold tracking-widest uppercase">
            Round <span className="text-accent">{currentRound}</span> is open
          </h1>
          <p className="text-muted leading-relaxed">
            The join window for round{" "}
            <span className="text-ink font-mono tabular-nums">{currentRound}</span> is still open.
            Register now and the backend will land your <span className="text-ink">join</span>{" "}
            transaction on-chain immediately — you'll be playing within a couple of blocks.
          </p>
        </header>

        <section className="bg-panel border border-edge rounded p-6 space-y-4">
          <h2 className="text-ink text-sm uppercase tracking-widest">What happens when you register</h2>
          <ol className="text-muted text-sm leading-relaxed list-decimal list-inside space-y-1">
            <li>
              Your wallet signs a SNIP-12 message:{" "}
              <span className="text-ink italic">
                "I am user 0x… and I register for round {nextRound}"
              </span>
              . Off-chain, no gas.
            </li>
            <li>
              The signature is hashed into your secret round identity (a 252-bit felt). Hunters
              will try to identify it by your disclosures.
            </li>
            <li>
              The backend runs the SNIP-36 prove + join cycle on-chain (it pays the gas; in this
              demo, the on-chain <span className="text-ink">player_owner</span> is the
              relayer wallet, not yours — see the repo README for the V0-proper outside-execution
              path that preserves your wallet binding).
            </li>
          </ol>
        </section>

        <section className="space-y-3">
          <button
            onClick={onRegister}
            disabled={busy}
            className="px-8 py-3 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded font-medium uppercase tracking-widest text-base disabled:opacity-50"
          >
            {confirming
              ? "confirming on-chain…"
              : joining
                ? "proving registration..."
                : signing
                  ? "signing…"
                  : `Register for round ${nextRound}`}
          </button>
          {confirming && !error && (
            <p className="text-muted text-xs font-mono">
              Join submitted. Waiting for it to confirm on-chain before you can
              disclose — this is usually a few blocks.
            </p>
          )}
          {confirming && joinTxHash && (
            <p className="text-muted text-xs font-mono break-all">
              tx{" "}
              <a
                href={`https://voyager.online/tx/${joinTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="text-accent underline underline-offset-2"
              >
                {joinTxHash}
              </a>
            </p>
          )}
          {error && (
            <p className="text-danger text-xs font-mono">
              {confirming ? error : `Sign failed: ${error}`}
            </p>
          )}
          {confirming && onCancel && (
            <button
              onClick={onCancel}
              className="text-xs text-muted hover:text-ink underline underline-offset-2"
            >
              start over
            </button>
          )}
        </section>
      </div>
    </main>
  );
}
