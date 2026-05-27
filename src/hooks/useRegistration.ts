// Wallet-registration state machine. Owns the user's per-round identity:
//   idle    — nothing registered yet
//   signing — wallet prompt is open
//   ready   — signature received, derived address + decoys computed,
//             and pushed into the mock store for activation when the
//             registered round begins
//
// In-memory only. We deliberately don't persist across page reloads — the
// in-browser mock simulation resets to round 1 on refresh anyway, so any
// stored registration would point at a now-stale round number.

import { useCallback, useState } from "react";
import type { WalletAccount } from "starknet";
import {
  deriveAddressFromSignature,
  generateSeededDecoys,
  signRegistration,
} from "../lib/registration";
import { mockStore } from "../mock/store";

const DECOY_COUNT = 50_000;

interface ReadyRegistration {
  walletAddress: string;
  derivedAddress: string;
  /** Round this signature registers the user for. */
  roundNumber: number;
  /** 50 k deterministic decoys seeded by `derivedAddress`. */
  decoys: string[];
}

type Status = "idle" | "signing" | "ready";

interface State {
  status: Status;
  data: ReadyRegistration | null;
  error: string | null;
}

export function useRegistration() {
  const [state, setState] = useState<State>({
    status: "idle",
    data: null,
    error: null,
  });

  const register = useCallback(
    async (account: WalletAccount, walletAddress: string, roundNumber: number) => {
      setState({ status: "signing", data: null, error: null });
      try {
        const sig = await signRegistration(account, walletAddress, roundNumber);
        const derivedAddress = await deriveAddressFromSignature(sig);
        const decoys = generateSeededDecoys(derivedAddress, DECOY_COUNT);
        const data: ReadyRegistration = {
          walletAddress,
          derivedAddress,
          roundNumber,
          decoys,
        };
        // Hand the registration to the mock store. If `roundNumber` is the
        // current round, the store activates immediately; otherwise it queues
        // until the round timer fires.
        mockStore.setPendingRegistration({
          walletAddress,
          derivedAddress,
          forRound: roundNumber,
          decoys,
        });
        setState({ status: "ready", data, error: null });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setState({ status: "idle", data: null, error: msg });
      }
    },
    [],
  );

  const clear = useCallback(() => {
    mockStore.clearPendingRegistration();
    setState({ status: "idle", data: null, error: null });
  }, []);

  return { ...state, register, clear };
}

export type Registration = ReadyRegistration;
