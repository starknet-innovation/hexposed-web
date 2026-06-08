// "Prove on my laptop" opt-in — a compact toggle for the top bar (near
// connect/disconnect). When a dinner companion is detected and ready, the
// player can choose to prove locally (the proof never leaves their machine)
// instead of on the backend; the choice applies app-wide (registration +
// disclose) and is persisted. Renders nothing when no dinner is running.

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
  if (!dinner) return null; // no companion running — nothing to offer
  const mock = dinner.prover === "mock";
  const off = disabled || !dinner.ready;
  const on = enabled && dinner.ready;
  const help = !dinner.ready
    ? "dinner is running but has no prover configured — set a mainnet RPC + prover, then reload"
    : mock
      ? "dinner is in mock-prover mode — proofs won't verify on-chain; configure a real prover"
      : `prove locally via dinner${dinner.version ? ` v${dinner.version}` : ""} — the proof never leaves your machine`;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={off}
      onClick={() => onToggle(!enabled)}
      title={help}
      className="flex items-center gap-2 text-xs uppercase tracking-widest select-none disabled:opacity-50 disabled:cursor-not-allowed"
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
  );
}
