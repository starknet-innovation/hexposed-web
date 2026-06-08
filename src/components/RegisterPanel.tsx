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
  /** Click handler for the Register button — signs the SNIP-9 outside-execution. */
  onRegister: () => void;
  /** Disables the button while a signing OR on-chain join is in flight. */
  signing: boolean;
  /** True while the proof is being generated **on the user's own machine** (the
   * local-proving path). Shifts button copy to "proving on your laptop…". */
  proving?: boolean;
  /** dinner's job sub-status while `proving` (e.g. "queued" → "proving"). */
  proveDetail?: string;
  /** True between the SNIP-9 sign succeeding and the relayer's /v1/join
   * returning a tx hash — i.e. while the proof is being generated. Shifts
   * button copy to "proving registration…". */
  joining?: boolean;
  /** True after /v1/join returns, while we wait for the join to show up
   * ACTIVE on-chain. We don't advance to the disclosure screen until then. */
  confirming?: boolean;
  /** The submitted join tx hash, shown during `confirming` so the user can
   * track it on a block explorer. */
  joinTxHash?: string;
  /** True when the round is in the REGISTRATION phase (operator hasn't started
   * play). Shifts the copy from "you'll be playing in a couple of blocks" to
   * "you'll join the lobby and wait for the operator to start". */
  registrationPhase?: boolean;
  /** Abandon the current (e.g. never-confirming) registration and return to a
   * clean register state. Shown during `confirming`. */
  onCancel?: () => void;
  /** Last attempt's message: a sign/submit failure, or (during `confirming`)
   * an on-chain-confirmation timeout note. */
  error: string | null;
  /** A dinner local-proving companion answered `/health` (running). */
  localProvingAvailable?: boolean;
  /** dinner is present AND has a real prover configured (ready to prove). */
  localProvingReady?: boolean;
  /** dinner's version, for the hint line. */
  localProvingVersion?: string;
  /** dinner is in mock-prover mode — proofs won't verify on-chain. */
  localProvingMock?: boolean;
  /** Whether the user opted to prove locally. */
  useLocalProving?: boolean;
  /** Toggle the local-proving opt-in. */
  onToggleLocalProving?: (v: boolean) => void;
}

export function RegisterPanel({
  currentRound,
  nextRound,
  onRegister,
  signing,
  proving,
  proveDetail,
  joining,
  confirming,
  joinTxHash,
  onCancel,
  error,
  registrationPhase,
  localProvingAvailable,
  localProvingReady,
  localProvingVersion,
  localProvingMock,
  useLocalProving,
  onToggleLocalProving,
}: Props) {
  const busy = signing || proving || joining || confirming;
  return (
    <main className="h-full overflow-auto px-6 py-12 flex justify-center">
      <div className="w-full max-w-2xl space-y-8">
        <header className="space-y-3">
          <h1 className="text-ink text-3xl font-semibold tracking-widest uppercase">
            Round <span className="text-accent">{currentRound}</span>{" "}
            {registrationPhase ? "— registration open" : "is open"}
          </h1>
          <p className="text-muted leading-relaxed">
            {registrationPhase ? (
              <>
                Round{" "}
                <span className="text-ink font-mono tabular-nums">{currentRound}</span> is in its{" "}
                <span className="text-ink">registration</span> phase. Register now and the backend
                lands your <span className="text-ink">join</span> on-chain — then you'll wait in the
                lobby until the operator starts the game. Disclosing opens once play begins.
              </>
            ) : (
              <>
                The join window for round{" "}
                <span className="text-ink font-mono tabular-nums">{currentRound}</span> is still open.
                Register now and the backend will land your <span className="text-ink">join</span>{" "}
                transaction on-chain immediately — you'll be playing within a couple of blocks.
              </>
            )}
          </p>
        </header>

        <section className="bg-panel border border-edge rounded p-6 space-y-4">
          <h2 className="text-ink text-sm uppercase tracking-widest">What happens when you register</h2>
          <ol className="text-muted text-sm leading-relaxed list-decimal list-inside space-y-1">
            <li>
              A random <span className="text-ink">secret</span> (a 252-bit felt) is generated in
              your browser — your private round identity. Hunters try to recover it from the
              digits you disclose. It never leaves this device except inside the proof.
            </li>
            <li>
              Your wallet signs a <span className="text-ink">SNIP-9 outside-execution</span>{" "}
              authorizing a relayer to run <span className="text-ink">prove_join(secret)</span> as
              you. One signature, off-chain, no gas.
            </li>
            <li>
              The relayer proves and submits your <span className="text-ink">join</span> on-chain
              and pays the gas. Because it dispatches through your account, the on-chain{" "}
              <span className="text-ink">player_owner</span> is{" "}
              <span className="text-ink">your wallet</span> — not the relayer. You're in once the
              transaction confirms.
            </li>
          </ol>
        </section>

        {localProvingAvailable && (
          <section className="bg-panel border border-edge rounded p-4 space-y-2">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!useLocalProving}
                disabled={busy || !localProvingReady}
                onChange={(e) => onToggleLocalProving?.(e.target.checked)}
                className="mt-1 accent-accent"
              />
              <span className="text-sm leading-relaxed">
                <span className="text-ink uppercase tracking-widest text-xs">
                  Prove on my laptop
                </span>
                <span className="text-muted block">
                  Generate the join proof locally via your{" "}
                  <span className="text-ink">dinner</span> companion
                  {localProvingVersion ? ` (v${localProvingVersion})` : ""} — the proof never
                  leaves your machine. Takes a few minutes instead of seconds.
                </span>
              </span>
            </label>
            {!localProvingReady && (
              <p className="text-muted text-xs font-mono">
                dinner is running but has no prover configured — open it and set a mainnet
                RPC + prover, then reload.
              </p>
            )}
            {localProvingReady && localProvingMock && useLocalProving && (
              <p className="text-danger text-xs font-mono">
                dinner is in mock-prover mode — proofs won't verify on-chain. Configure a
                real prover first.
              </p>
            )}
          </section>
        )}

        <section className="space-y-3">
          <button
            onClick={onRegister}
            disabled={busy}
            className="px-8 py-3 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded font-medium uppercase tracking-widest text-base disabled:opacity-50"
          >
            {confirming
              ? "confirming on-chain…"
              : joining
                ? "submitting…"
                : proving
                  ? "proving on your laptop…"
                  : signing
                    ? "signing…"
                    : `Register for round ${nextRound}`}
          </button>
          {proving && !error && (
            <p className="text-muted text-xs font-mono">
              Proving locally{proveDetail ? ` (${proveDetail})` : ""} — this runs on your
              machine and can take a few minutes. Keep this tab open.
            </p>
          )}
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
