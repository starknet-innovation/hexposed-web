// V0 wallet-in-proof registration.
//
// Flow on click (idle → signing → joining → ready):
//   1. Generate a uniform random 251-bit `secret`.
//   2. Compute `player_id = poseidon([secret])`.
//   3. Build a SNIP-9 OutsideExecution-v3 payload whose inner call is
//      `game.prove_join(secret)`. Wallet signs it.
//   4. Persist `{walletAddress, secret, playerId, factoryAddress, roundNumber,
//      joinTxHash, joinedAt}` to localStorage before POSTing so a network
//      hiccup mid-flight doesn't lose the disclose key.
//   5. POST `{wallet, outside_execution, signature}` to backend
//      `/v1/join`. Backend wraps in relayer outer, prove-and-submits Tx B
//      `game.join(player_id, wallet)`, returns `{player_id, tx_hash}`.
//
// `restoreFromStorage(walletAddress, factoryAddress, currentRound)` hydrates
// the hook's state on page load when a matching localStorage entry exists,
// so refresh doesn't kick the user back to the register screen.

import { useCallback, useState } from "react";
import { hash, type WalletAccount } from "starknet";
import { api } from "../lib/api";
import { computePlayerId } from "../lib/poseidon";
import {
  clearRegistration,
  findMatchingRegistration,
  saveRegistration,
  type StoredRegistration,
} from "../lib/persistence";
import {
  buildOutsideExecutionTypedData,
  generateRandomSecret,
  outsideExecutionToWire,
  randomNonce,
} from "../lib/snip9";
import { mockStore } from "../mock/store";

interface ReadyRegistration {
  walletAddress: string;
  /** The 252-bit round identity (= what `address` used to mean in pre-V0). */
  derivedAddress: string;
  /** Round registered for. */
  roundNumber: number;
  /** V0: tx hash for the on-chain join. */
  joinTxHash?: string;
}

type Status = "idle" | "signing" | "joining" | "ready";

interface State {
  status: Status;
  data: ReadyRegistration | null;
  error: string | null;
}

interface RegisterContext {
  /** Factory address — pins the localStorage entry to a specific deploy. */
  factoryAddress: string;
  /** Round contract (this round's game). */
  gameContract: string;
  /** Relayer address (the only `caller` we authorize in OutsideExecution). */
  relayerAddress: string;
  /** Chain id short-string, e.g. `"SN_MAIN"`. */
  chainId: string;
}

export function useRegistration() {
  const [state, setState] = useState<State>({
    status: "idle",
    data: null,
    error: null,
  });

  const register = useCallback(
    async (
      account: WalletAccount,
      walletAddress: string,
      roundNumber: number,
      ctx: RegisterContext,
    ) => {
      setState({ status: "signing", data: null, error: null });
      try {
        // (1) random secret.
        const secret = generateRandomSecret();
        const playerId = computePlayerId(secret);

        // (2) build the SNIP-9 OutsideExecution typed data.
        const nonce = randomNonce();
        const now = Math.floor(Date.now() / 1000);
        const executeAfter = now - 60; // tolerate small clock drift
        const executeBefore = now + 600; // 10 min window
        const typedData = buildOutsideExecutionTypedData({
          caller: ctx.relayerAddress,
          nonce,
          executeAfter,
          executeBefore,
          gameContract: ctx.gameContract,
          secret,
          chainId: ctx.chainId,
        });

        // (3) wallet signs.
        const rawSig = (await account.signMessage(typedData)) as unknown;
        const signature = normaliseSignature(rawSig);

        // (4) Persist NOW (before the backend hop). If the network call
        // fails halfway, we still know our secret and can recover via
        // read-only-then-disclose-resubmit if we want to extend that later.
        // Also write to the mock store so mock mode's downstream logic still
        // sees a pending registration.
        const stored: StoredRegistration = {
          walletAddress,
          secret,
          playerId,
          factoryAddress: ctx.factoryAddress,
          roundNumber,
          joinTxHash: "",
          joinedAt: now,
        };
        saveRegistration(stored);
        mockStore.setPendingRegistration({
          walletAddress,
          derivedAddress: secret,
          forRound: roundNumber,
        });

        // (5) POST to backend.
        setState({ status: "joining", data: null, error: null });
        const result = await api.joinOnChain({
          wallet: walletAddress,
          outside_execution: outsideExecutionToWire({
            caller: ctx.relayerAddress,
            nonce,
            executeAfter,
            executeBefore,
            gameContract: ctx.gameContract,
            secret,
            chainId: ctx.chainId,
          }),
          signature,
        });

        // Update stored tx hash now that we have it.
        saveRegistration({ ...stored, joinTxHash: result.tx_hash });

        setState({
          status: "ready",
          data: {
            walletAddress,
            derivedAddress: secret,
            roundNumber,
            joinTxHash: result.tx_hash,
          },
          error: null,
        });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setState({ status: "idle", data: null, error: msg });
      }
    },
    [],
  );

  /**
   * Reload state from localStorage when the user opens the page on a
   * registration that already exists. Returns `true` if hydration
   * succeeded; the App can then route directly into the game grid.
   */
  const restoreFromStorage = useCallback(
    (walletAddress: string, factoryAddress: string, currentRound: number): boolean => {
      const found = findMatchingRegistration(walletAddress, factoryAddress, currentRound);
      if (!found) return false;
      setState({
        status: "ready",
        data: {
          walletAddress: found.walletAddress,
          derivedAddress: found.secret,
          roundNumber: found.roundNumber,
          joinTxHash: found.joinTxHash || undefined,
        },
        error: null,
      });
      mockStore.setPendingRegistration({
        walletAddress: found.walletAddress,
        derivedAddress: found.secret,
        forRound: found.roundNumber,
      });
      return true;
    },
    [],
  );

  const clear = useCallback((walletAddress?: string) => {
    mockStore.clearPendingRegistration();
    if (walletAddress) clearRegistration(walletAddress);
    setState({ status: "idle", data: null, error: null });
  }, []);

  return { ...state, register, restoreFromStorage, clear };
}

export type Registration = ReadyRegistration;

/** Normalise the wallet's signature shape. */
function normaliseSignature(sig: unknown): string[] {
  if (Array.isArray(sig)) return sig.map((x) => String(x));
  if (typeof sig === "object" && sig !== null) {
    const obj = sig as { r?: unknown; s?: unknown; signature?: unknown };
    if (Array.isArray(obj.signature)) return obj.signature.map(String);
    if (obj.r !== undefined && obj.s !== undefined) return [String(obj.r), String(obj.s)];
  }
  throw new Error("unexpected signature shape from wallet");
}

// Touch the import so unused-vars stays quiet — hash is re-exported from
// snip9; this hook doesn't compute selectors directly.
void hash;
