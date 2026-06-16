// "Prove on my laptop" opt-in — a compact toggle for the top bar (near
// connect/disconnect). OFF by default. Clicking it probes for the dinner
// companion app on the user's machine (the only point at which the browser's
// local-network access prompt appears — a deliberate, user-initiated moment).
// While probing it shows "Looking for dinner…"; on success the toggle turns on
// (proofs are generated locally and never leave the machine); on failure it
// shows how to install dinner.

import type { LocalProvingStatus } from "../hooks/useLocalProving";

/** Where to get the dinner companion app. */
const INSTALL_URL =
  "https://docs.google.com/document/d/1BQEQFJY1shkaVav_1CSe267imnrGpYSDK2SNdMe37zE/edit?tab=t.0#heading=h.h4jixf7ad35b";

export interface DinnerInfo {
  baseUrl: string;
  version?: string;
  prover?: string;
  ready: boolean;
}

interface Props {
  /** Detected dinner companion, or null when none is running / not yet probed. */
  dinner: DinnerInfo | null;
  /** Current local-proving lifecycle state. */
  status: LocalProvingStatus;
  /** Start detection (idle/unavailable) or turn off (ready). */
  onToggle: () => void;
  /** Disable the control (e.g. while a prove is in flight). */
  disabled?: boolean;
}

export function LocalProvingToggle({ dinner, status, onToggle, disabled }: Props) {
  const detecting = status === "detecting";
  const on = status === "ready";
  const mock = on && dinner?.prover === "mock";
  // Non-interactive while probing or while a prove is in flight.
  const locked = disabled || detecting;

  const tooltip = on
    ? mock
      ? "dinner is in mock-prover mode — proofs won't verify on-chain; configure a real prover"
      : `proving locally via dinner${dinner?.version ? ` v${dinner.version}` : ""} — the proof never leaves your machine`
    : detecting
      ? "Looking for the dinner companion app on your machine…"
      : "Prove on your own machine. Clicking checks for the dinner companion app (your browser may ask to access your local network).";

  return (
    <div className="flex items-center gap-2">
      {/* Status messages, shown only when relevant. */}
      {detecting && (
        <span className="text-xs text-muted italic">Looking for dinner, the proving companion app…</span>
      )}
      {status === "unavailable" && (
        <span className="text-xs text-danger max-w-xs">
          Dinner not accessible. Install it{" "}
          <a
            href={INSTALL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-ink"
          >
            here
          </a>{" "}
          then refresh
        </span>
      )}

      <span title={tooltip} className={`inline-flex${locked ? " cursor-not-allowed" : ""}`}>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          disabled={locked}
          onClick={() => {
            if (!locked) onToggle();
          }}
          title={tooltip}
          className="flex items-center gap-2 text-xs uppercase tracking-widest select-none disabled:opacity-50 disabled:pointer-events-none"
        >
          <span className={on ? "text-accent" : "text-muted"}>
            {detecting ? "checking…" : `prove locally${on && mock ? " ⚠" : ""}`}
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
    </div>
  );
}
