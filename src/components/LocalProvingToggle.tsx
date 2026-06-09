// "Prove on my laptop" opt-in — a compact toggle for the top bar (near
// connect/disconnect). When a dinner companion is detected and ready, the
// player can choose to prove locally (the proof never leaves their machine)
// instead of on the backend; the choice applies app-wide (registration +
// disclose) and is persisted. When no dinner is running it still shows, but
// greyed out and non-interactive, nudging the user to install dinner.

export interface DinnerInfo {
  baseUrl: string;
  version?: string;
  prover?: string;
  ready: boolean;
}

interface Props {
  /** Detected dinner companion, or null when none is running. */
  dinner: DinnerInfo | null;
  /** Whether local proving is currently chosen. */
  enabled: boolean;
  /** Toggle handler. */
  onToggle: (v: boolean) => void;
  /** Disable the control (e.g. while a prove is in flight). */
  disabled?: boolean;
}

export function LocalProvingToggle({ dinner, enabled, onToggle, disabled }: Props) {
  const mock = dinner?.prover === "mock";
  const ready = dinner?.ready === true;
  // Disabled (and non-interactive) whenever there's no usable dinner.
  const off = disabled || !ready;
  const on = enabled && ready;
  const help = !dinner
    ? "Install Dinner to prove locally, all the cool kids do it"
    : !dinner.ready
      ? "dinner is running but has no prover configured — set a mainnet RPC + prover, then reload"
      : mock
        ? "dinner is in mock-prover mode — proofs won't verify on-chain; configure a real prover"
        : `prove locally via dinner${dinner.version ? ` v${dinner.version}` : ""} — the proof never leaves your machine`;
  return (
    // The tooltip lives on the wrapper span: a *disabled* button still captures
    // the pointer but shows no tooltip, so we set `pointer-events:none` on the
    // disabled button (below) to let the hover fall through to this span — which
    // is never disabled, so the "install dinner" nudge appears. The span also
    // carries the not-allowed cursor in that state.
    <span title={help} className={`inline-flex${off ? " cursor-not-allowed" : ""}`}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={off}
        onClick={() => {
          if (!off) onToggle(!enabled);
        }}
        title={help}
        className="flex items-center gap-2 text-xs uppercase tracking-widest select-none disabled:opacity-50 disabled:pointer-events-none"
      >
        <span className={on ? "text-accent" : "text-muted"}>
          prove locally{on && mock ? " ⚠" : ""}
        </span>
        {/* track */}
        <span
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
            on ? "bg-accent/30 border-accent" : "bg-bg border-edge"
          }`}
        >
          {/* thumb */}
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
              on ? "translate-x-4 bg-accent" : "translate-x-1 bg-muted"
            }`}
          />
        </span>
      </button>
    </span>
  );
}
