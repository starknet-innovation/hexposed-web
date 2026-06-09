// App-wide "prove on my laptop" state: detect the dinner companion, hold the
// persisted opt-in, and resolve the prove target. Shared by every view that
// renders the top-bar toggle (round view + rounds index) and by the proving
// call sites (registration + disclose), so detection and the preference stay
// consistent across routes.

import { useCallback, useEffect, useMemo, useState } from "react";
import { detectDinner } from "../lib/dinner";
import type { DinnerInfo } from "../components/LocalProvingToggle";

const USE_REAL = (import.meta.env.VITE_USE_REAL_BACKEND as string | undefined) === "1";
const STORAGE_KEY = "hexposed.localProving";

export interface LocalProving {
  /** Detected companion, or null when none is running (real mode only). */
  dinner: DinnerInfo | null;
  /** Whether the user opted to prove locally (persisted). */
  enabled: boolean;
  /** Set + persist the opt-in. */
  setEnabled: (v: boolean) => void;
  /** Resolved prove target — `{baseUrl, network}` when enabled AND dinner is
   * ready, else null (prove on the backend). */
  target: { baseUrl: string; network: string } | null;
}

export function useLocalProving(): LocalProving {
  const [dinner, setDinner] = useState<DinnerInfo | null>(null);
  const [enabled, setEnabledState] = useState(() => localStorage.getItem(STORAGE_KEY) === "1");

  useEffect(() => {
    if (!USE_REAL) return; // mock mode never proves for real
    let live = true;
    void detectDinner().then((d) => {
      if (!live) return;
      setDinner(d);
      // Default ON when dinner is available and the user hasn't made an explicit
      // choice yet (no stored preference). An explicit off ("0") is respected.
      // Not persisted, so it stays a default rather than a committed choice.
      if (d?.ready && localStorage.getItem(STORAGE_KEY) === null) {
        setEnabledState(true);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const setEnabled = useCallback((v: boolean) => {
    setEnabledState(v);
    try {
      localStorage.setItem(STORAGE_KEY, v ? "1" : "0");
    } catch {
      /* private mode / storage disabled — in-memory only */
    }
  }, []);

  // The game is pinned to mainnet, so the dinner network is too.
  const target = useMemo(
    () => (dinner?.ready && enabled ? { baseUrl: dinner.baseUrl, network: "mainnet" } : null),
    [dinner, enabled],
  );

  return { dinner, enabled, setEnabled, target };
}
