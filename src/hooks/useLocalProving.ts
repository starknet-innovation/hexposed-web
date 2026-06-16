// App-wide "prove on my laptop" state: hold the opt-in, detect the dinner
// companion ON DEMAND (never on page load), and resolve the prove target.
// Shared by every view that renders the top-bar toggle (round view + rounds
// index) and by the proving call sites (registration + disclose).
//
// IMPORTANT: detection probes a localhost address, which makes the browser show
// a "this site wants to access devices on your local network" prompt. We must
// NOT do that on first visit — it's alarming and unexplained. So detection only
// runs when the user explicitly clicks "prove locally". Default is OFF.

import { useCallback, useEffect, useMemo, useState } from "react";
import { detectDinner } from "../lib/dinner";
import type { DinnerInfo } from "../components/LocalProvingToggle";

/**
 * Local-proving lifecycle:
 *   idle        — off; no companion probed yet (initial state, every load)
 *   detecting   — user clicked; probing for dinner ("Looking for dinner…")
 *   ready       — dinner found and usable; local proving is ON
 *   unavailable — dinner not found / not ready / access denied
 */
export type LocalProvingStatus = "idle" | "detecting" | "ready" | "unavailable";

export interface LocalProving {
  /** Detected companion, or null when none is running / not yet probed. */
  dinner: DinnerInfo | null;
  status: LocalProvingStatus;
  /** Whether local proving is active (status === "ready"). */
  enabled: boolean;
  /** Start detection (when idle/unavailable) or turn off (when ready). */
  toggle: () => void;
  /** Resolved prove target — `{baseUrl, network}` when ready, else null
   * (prove on the backend). */
  target: { baseUrl: string; network: string } | null;
}

export function useLocalProving(): LocalProving {
  const [dinner, setDinner] = useState<DinnerInfo | null>(null);
  const [status, setStatus] = useState<LocalProvingStatus>("idle");

  const toggle = useCallback(() => {
    if (status === "detecting") return; // a probe is already in flight
    if (status === "ready") {
      // Turn local proving back off.
      setDinner(null);
      setStatus("idle");
      return;
    }
    // idle | unavailable → enter "detecting". The actual probe runs in the
    // effect below, AFTER this state paints, so the user sees "Looking for
    // dinner…" before the browser's local-network access prompt appears.
    setStatus("detecting");
  }, [status]);

  // Probe for dinner once the "detecting" state has rendered. Keeping the
  // network call out of the click handler guarantees the "Looking for dinner…"
  // message is on screen before the access prompt (the request triggers it).
  //
  // A refused localhost connection (dinner not running) rejects almost
  // instantly, so without a floor the "Looking for dinner…" line would flash by
  // and the result would feel abrupt. Hold the "detecting" state for at least
  // MIN_DETECT_MS so the search reads as deliberate.
  useEffect(() => {
    if (status !== "detecting") return;
    let live = true;
    const MIN_DETECT_MS = 10_000;
    const minDelay = new Promise((r) => setTimeout(r, MIN_DETECT_MS));
    void Promise.all([detectDinner(), minDelay]).then(([d]) => {
      if (!live) return;
      setDinner(d); // may be null, or non-null but not ready
      setStatus(d?.ready ? "ready" : "unavailable");
    });
    return () => {
      live = false;
    };
  }, [status]);

  const enabled = status === "ready";

  // The game is pinned to mainnet, so the dinner network is too.
  const target = useMemo(
    () => (enabled && dinner?.ready ? { baseUrl: dinner.baseUrl, network: "mainnet" } : null),
    [enabled, dinner],
  );

  return { dinner, status, enabled, toggle, target };
}
