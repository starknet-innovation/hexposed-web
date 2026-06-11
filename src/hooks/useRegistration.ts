// V0 wallet-in-proof registration.
//
// Flow on click (idle → signing → joining → confirming → ready):
//   1. Generate a uniform random 251-bit `secret`.
//   2. Compute `player_id = poseidon([secret])`.
//   3. Build a SNIP-9 OutsideExecution-v3 payload whose inner call is
//      `game.prove_join(secret)`. Wallet signs it.
//   4. Persist `{walletAddress, secret, playerId, …, confirmed:false}` to
//      localStorage so a network hiccup / tab close mid-flight doesn't lose
//      the disclose key — but `confirmed:false` means the UI must NOT yet
//      treat us as registered.
//   5. POST `{wallet, outside_execution, signature}` to backend `/v1/join`.
//      Backend wraps in relayer outer, prove-and-submits Tx B
//      `game.join(player_id, wallet)`, returns `{player_id, tx_hash}`.
//   6. Poll `/v1/player/:id` until the player is ACTIVE on-chain, THEN flip to
//      `ready` (and mark the stored entry confirmed). We do not move the user
//      to the disclosure screen until this on-chain confirmation lands.
//
// `restoreFromStorage(walletAddress, factoryAddress, currentRound)` hydrates
// the hook's state on page load when a matching localStorage entry exists. A
// confirmed entry goes straight to `ready`; an unconfirmed one re-verifies
// on-chain first (so a join that never landed doesn't strand the user on the
// disclosure screen).

import { useCallback, useState } from "react";
import { type WalletAccount } from "starknet";
import { api } from "../lib/api";
import { proveLocally } from "../lib/dinner";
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
import { pollTxStatus, shortReason } from "../lib/tx";
import { normaliseSignature } from "../lib/signature";

interface ReadyRegistration {
  walletAddress: string;
  /** The 252-bit round identity (= what `address` used to mean in pre-V0). */
  derivedAddress: string;
  /** Round registered for. */
  roundNumber: number;
  /** V0: tx hash for the on-chain join. */
  joinTxHash?: string;
}

type Status = "idle" | "signing" | "proving" | "joining" | "confirming" | "ready";

interface State {
  status: Status;
  data: ReadyRegistration | null;
  error: string | null;
  /** Sub-status detail while `proving` locally (dinner's job status). */
  proveDetail?: string;
}

interface RegisterContext {
  /** Factory address — pins the localStorage entry to a specific deploy. */
  factoryAddress: string;
  /** Round contract (this round's game). */
  gameContract: string;
  /** Relayer address (pays gas for the join Tx B). */
  relayerAddress: string;
  /** Prover-account address — the OutsideExecution `caller` (= the Tx-A signer,
   * so the wallet's execute_from_outside_v2 caller check passes). */
  proverAccount: string;
  /** Chain id short-string, e.g. `"SN_MAIN"`. */
  chainId: string;
  /** When set, prove on the user's own machine via the dinner companion at this
   * base URL (prepare → local prove → submit) instead of having the backend
   * prove. `network` is the dinner network key (`"mainnet"` | `"testnet"`). */
  localProving?: { baseUrl: string; network: string };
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

        // (2) detect the wallet's SNIP-9 version server-side (the browser can't
        //     read the node directly — public nodes send no CORS headers). The
        //     backend inspects the account's entry points. We then sign the
        //     matching typed data and the backend calls the matching
        //     execute_from_outside* selector. Older accounts speak v1 only.
        const { version: detected, deployed } = await api.snip9Version(walletAddress);
        if (!deployed) {
          // Undeployed (counterfactual) account: it has no entry points yet, so
          // SNIP-9 can't be detected — but the real fix is to activate it, not
          // to switch wallets. Our join is gasless, so the user must deploy it
          // themselves first (any transaction activates it).
          throw new Error(
            "Your wallet isn't activated on Starknet yet. Open your wallet, add a little " +
              "STRK or ETH, and make any transaction to deploy it — then come back and register.",
          );
        }
        if (detected !== "1" && detected !== "2") {
          throw new Error(
            "This wallet doesn't support gasless joins (SNIP-9 outside execution). Try Ready or Braavos.",
          );
        }
        const version: "1" | "2" = detected;

        // (3) build the SNIP-9 OutsideExecution typed data.
        const nonce = randomNonce();
        const now = Math.floor(Date.now() / 1000);
        const executeAfter = now - 60; // tolerate small clock drift
        const executeBefore = now + 600; // 10 min window
        const typedData = buildOutsideExecutionTypedData({
          caller: ctx.proverAccount,
          nonce,
          executeAfter,
          executeBefore,
          gameContract: ctx.gameContract,
          secret,
          chainId: ctx.chainId,
          version,
        });

        // (3) wallet signs.
        const rawSig = (await account.signMessage(typedData)) as unknown;
        const signature = normaliseSignature(rawSig);

        // (4) Persist the secret NOW (confirmed:false). If the network call
        // fails or the tab closes mid-flight, we still hold the disclose key —
        // but confirmed:false means we won't show the disclosure screen yet.
        const stored: StoredRegistration = {
          walletAddress,
          secret,
          playerId,
          factoryAddress: ctx.factoryAddress,
          roundNumber,
          joinTxHash: "",
          joinedAt: now,
          confirmed: false,
        };
        saveRegistration(stored);

        // (5) Prove + submit Tx B. Two paths:
        //   • backend-prove (default): one POST /v1/join — the backend proves
        //     Tx A and relays Tx B.
        //   • local-prove (ctx.localProving): POST /v1/join/prepare to get a
        //     signed virtual Tx A, prove it on the user's own machine via the
        //     dinner companion, then POST /v1/join/submit with the proof. The
        //     proof is generated on the laptop; only it (never a key) leaves.
        const oeWire = outsideExecutionToWire({
          caller: ctx.proverAccount,
          nonce,
          executeAfter,
          executeBefore,
          gameContract: ctx.gameContract,
          secret,
          chainId: ctx.chainId,
        });
        let result: { player_id: string; tx_hash: string };
        if (ctx.localProving) {
          const prepared = await api.joinPrepare({
            wallet: walletAddress,
            outside_execution: oeWire,
            signature,
            version,
          });
          setState({ status: "proving", data: null, error: null, proveDetail: "starting" });
          const proof = await proveLocally({
            baseUrl: ctx.localProving.baseUrl,
            network: ctx.localProving.network,
            transaction: prepared.transaction,
            blockNumber: prepared.block_number,
            label: `hexposed:join round ${roundNumber}`,
            onProgress: (s) =>
              setState((st) =>
                st.status === "proving" ? { ...st, proveDetail: s } : st,
              ),
          });
          setState({ status: "joining", data: null, error: null });
          result = await api.joinSubmit({
            wallet: walletAddress,
            outside_execution: oeWire,
            signature,
            version,
            proof,
          });
        } else {
          setState({ status: "joining", data: null, error: null });
          result = await api.joinOnChain({
            wallet: walletAddress,
            outside_execution: oeWire,
            signature,
            version,
          });
        }
        void api.poke(); // nudge the indexer so the new player shows fast
        saveRegistration({ ...stored, joinTxHash: result.tx_hash });

        const data: ReadyRegistration = {
          walletAddress,
          derivedAddress: secret,
          roundNumber,
          joinTxHash: result.tx_hash,
        };

        // (6) Wait for the join tx to (pre)confirm before moving the user to
        // the disclosure screen. Until then we sit in `confirming`.
        setState({ status: "confirming", data, error: null });
        const r = await pollTxStatus(result.tx_hash);
        if (r.confirmed) {
          saveRegistration({ ...stored, joinTxHash: result.tx_hash, confirmed: true });
          setState({ status: "ready", data, error: null });
        } else if (r.reverted) {
          // The join failed on-chain — drop the (doomed) stored entry so a
          // reload doesn't restore it, and let the user start over.
          clearRegistration(walletAddress, roundNumber);
          setState({
            status: "confirming",
            data,
            error: `Join reverted on-chain: ${shortReason(r.reason)}. Start over to try again.`,
          });
        } else {
          setState({
            status: "confirming",
            data,
            error:
              `Join submitted (tx ${result.tx_hash.slice(0, 10)}…) but not confirmed ` +
              `within 120s. It may still land — reload to re-check.`,
          });
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setState({ status: "idle", data: null, error: msg });
      }
    },
    [],
  );

  /**
   * Reload state from localStorage when the user opens the page on a
   * registration that already exists. A confirmed entry goes straight to
   * `ready`; an unconfirmed one re-verifies on-chain first. Returns `true` if
   * a matching entry was found (so the App routes away from the register
   * prompt while we confirm).
   */
  const restoreFromStorage = useCallback(
    (walletAddress: string, factoryAddress: string, currentRound: number): boolean => {
      const found = findMatchingRegistration(walletAddress, factoryAddress, currentRound);
      if (!found) {
        // No registration for this (wallet, round) — make sure we're showing
        // the register prompt, resetting any state left over from a different
        // round we navigated away from. Guarded so it doesn't loop or clobber
        // an in-flight registration.
        setState((s) => (s.status === "idle" ? s : { status: "idle", data: null, error: null }));
        return false;
      }

      const data: ReadyRegistration = {
        walletAddress: found.walletAddress,
        derivedAddress: found.secret,
        roundNumber: found.roundNumber,
        joinTxHash: found.joinTxHash || undefined,
      };
      // Confirmed previously → straight to the game.
      if (found.confirmed) {
        setState({ status: "ready", data, error: null });
        return true;
      }

      // Persisted but never observed on-chain — re-verify before showing the
      // disclosure screen, so a join that silently failed doesn't strand us.
      setState({ status: "confirming", data, error: null });
      void (async () => {
        if (!found.joinTxHash) {
          setState({
            status: "confirming",
            data,
            error: "Couldn't verify a prior join. Start over to register.",
          });
          return;
        }
        const r = await pollTxStatus(found.joinTxHash);
        if (r.confirmed) {
          saveRegistration({ ...found, confirmed: true });
          setState({ status: "ready", data, error: null });
        } else if (r.reverted) {
          clearRegistration(found.walletAddress, found.roundNumber);
          setState({
            status: "confirming",
            data,
            error: `Join reverted on-chain: ${shortReason(r.reason)}. Start over to try again.`,
          });
        } else {
          setState({
            status: "confirming",
            data,
            error: "Join not confirmed on-chain yet. Reload to re-check.",
          });
        }
      })();
      return true;
    },
    [],
  );

  const clear = useCallback((walletAddress?: string, roundNumber?: number) => {
    if (walletAddress && roundNumber !== undefined) clearRegistration(walletAddress, roundNumber);
    setState({ status: "idle", data: null, error: null });
  }, []);

  return { ...state, register, restoreFromStorage, clear };
}
