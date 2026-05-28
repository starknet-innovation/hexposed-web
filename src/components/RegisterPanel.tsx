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
  /** Last sign attempt's error message, if any. */
  error: string | null;
}

export function RegisterPanel({ currentRound, nextRound, onRegister, signing, joining, error }: Props) {
  return (
    <main className="h-full overflow-auto px-6 py-12 flex justify-center">
      <div className="w-full max-w-2xl space-y-8">
        <header className="space-y-3">
          <h1 className="text-ink text-3xl font-semibold tracking-widest uppercase">
            Round {currentRound} is already underway
          </h1>
          <p className="text-muted leading-relaxed">
            Players for round{" "}
            <span className="text-ink font-mono tabular-nums">{currentRound}</span> registered before
            it started — joining mid-round would break the anonymity-set guarantees. Register now
            for round{" "}
            <span className="text-ink font-mono tabular-nums">{nextRound}</span> and you'll be
            seated as soon as it begins.
          </p>
        </header>

        <section className="bg-panel border border-edge rounded p-6 space-y-4">
          <h2 className="text-ink text-sm uppercase tracking-widest">What happens when you register</h2>
          <ol className="text-muted text-sm leading-relaxed list-decimal list-inside space-y-1">
            <li>
              Your wallet signs a message:{" "}
              <span className="text-ink italic">
                "I am user 0x… and I register for round {nextRound}"
              </span>
              .
            </li>
            <li>The signature is hashed into your secret round identity (a 252-bit felt).</li>
            <li>
              When round{" "}
              <span className="text-ink font-mono tabular-nums">{nextRound}</span> starts you'll be
              dropped in as a player. The round's anonymity-set decoys are minted at round start,
              and other people have to identify you by your disclosures.
            </li>
          </ol>
        </section>

        <section className="space-y-3">
          <button
            onClick={onRegister}
            disabled={signing}
            className="px-8 py-3 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded font-medium uppercase tracking-widest text-base disabled:opacity-50"
          >
            {joining
              ? "joining on-chain…"
              : signing
                ? "signing…"
                : `Register for round ${nextRound}`}
          </button>
          {error && (
            <p className="text-danger text-xs font-mono">Sign failed: {error}</p>
          )}
        </section>
      </div>
    </main>
  );
}
