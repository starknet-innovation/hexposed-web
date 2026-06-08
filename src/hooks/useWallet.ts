// Wallet connection state, lifted out of SiteHeader so the App-level route
// gate can know whether a wallet is connected (the "/" landing depends on
// this). Use @starknet-io/get-starknet per the starknet-js skill doc.

import { useCallback, useEffect, useState } from "react";
import { connect, disconnect } from "@starknet-io/get-starknet";
import { constants, WalletAccount } from "starknet";

/**
 * RPC endpoint used to wrap the selected wallet in a `WalletAccount`. The
 * value matters once we start sending transactions; for connect-only chrome
 * any healthy mainnet endpoint works. Lava is what the skill doc uses.
 */
const RPC_URL = "https://rpc.starknet.lava.build";

/** The game runs on mainnet (the backend is pinned to SN_MAIN), so the wallet
 * must be on mainnet too — otherwise the address won't be deployed there and
 * the SNIP-9 signature (built for SN_MAIN) won't validate. */
const EXPECTED_CHAIN = constants.StarknetChainId.SN_MAIN; // 0x534e5f4d41494e
const NETWORK_LABEL = "Starknet Mainnet";

/** Minimal view of the wallet object's JSON-RPC `request` method (SNIP-?). */
type Requestable = { request: (call: { type: string; params?: unknown }) => Promise<unknown> };

/** The wallet extension's *currently selected* chain id, or null if the wallet
 * doesn't support the query. NB: this is the wallet's network, not the nodeUrl
 * we wrap it with — `WalletAccount.getChainId()` would report the RPC's chain. */
async function walletChainId(swo: unknown): Promise<string | null> {
  try {
    const id = await (swo as Requestable).request({ type: "wallet_requestChainId" });
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** Ensure the wallet is on the expected chain; best-effort prompt to switch if
 * not. Returns true when on (or after switching to) the right network, false if
 * it's on the wrong one and wouldn't switch. Null chain id (unsupported) is
 * treated as OK so we don't lock out wallets that don't expose the query. */
async function ensureNetwork(swo: unknown): Promise<boolean> {
  let chain = await walletChainId(swo);
  if (chain === null || chain === EXPECTED_CHAIN) return true;
  try {
    await (swo as Requestable).request({
      type: "wallet_switchStarknetChain",
      params: { chainId: EXPECTED_CHAIN },
    });
  } catch {
    /* wallet refused / doesn't support switching — fall through to re-check */
  }
  chain = await walletChainId(swo);
  return chain === null || chain === EXPECTED_CHAIN;
}

/**
 * LocalStorage flag set when the user clicks Disconnect. The silent
 * reconnect on mount honours it — without this gate, get-starknet's
 * `modalMode: "neverAsk"` (and/or the wallet extension's own auto-enable)
 * picks the previously-authorised wallet back up after a refresh, even
 * though we already called `disconnect({ clearLastWallet: true })`.
 */
const DISCONNECTED_FLAG = "hexposed.wallet.disconnected";

export interface WalletConn {
  /** Connected wallet account address, or null when no wallet is connected. */
  address: string | null;
  /**
   * Live WalletAccount instance — needed for signing typed data (e.g. round
   * registration). Null when no wallet is connected.
   */
  account: WalletAccount | null;
  /** True while a connect/disconnect operation is in flight. */
  busy: boolean;
  /** A connect-time problem to surface (e.g. wrong network). Null when fine. */
  error: string | null;
  /** Open the wallet selector modal and connect. */
  connect: () => Promise<void>;
  /** Disconnect the current wallet (no-op when none is connected). */
  disconnect: () => Promise<void>;
}

export function useWallet(): WalletConn {
  const [address, setAddress] = useState<string | null>(null);
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Try a silent reconnect on mount — if a wallet was previously authorized
  // we get the address back without prompting. Skipped when the user
  // explicitly clicked Disconnect last session (DISCONNECTED_FLAG sticks
  // around in localStorage until the next deliberate Connect).
  useEffect(() => {
    if (localStorage.getItem(DISCONNECTED_FLAG) === "1") return;
    let cancelled = false;
    (async () => {
      try {
        const swo = await connect({ modalMode: "neverAsk", modalTheme: "dark" });
        if (cancelled || !swo) return;
        // Don't auto-restore onto the wrong network; surface it instead of
        // silently presenting a connected-but-unusable wallet.
        if (!(await ensureNetwork(swo))) {
          if (!cancelled) setError(`Wrong network — switch your wallet to ${NETWORK_LABEL} and reconnect.`);
          return;
        }
        const wa = await WalletAccount.connect({ nodeUrl: RPC_URL }, swo);
        if (!cancelled) {
          setError(null);
          setAccount(wa);
          setAddress(wa.address);
        }
      } catch {
        // No prior connection or user denied — stay disconnected silently.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const doConnect = useCallback(async () => {
    setBusy(true);
    try {
      // `modalTheme: "dark"` matches the rest of the site chrome. Without it
      // the modal defaults to `"system"` and renders wallet names in muted
      // grey on white whenever the OS is set to light mode.
      const swo = await connect({ modalMode: "alwaysAsk", modalTheme: "dark" });
      if (!swo) return; // user dismissed the modal
      // Make sure the wallet is on mainnet (prompt a switch if not) before we
      // treat it as connected — a wrong-network wallet can't register.
      if (!(await ensureNetwork(swo))) {
        setError(`Wrong network — switch your wallet to ${NETWORK_LABEL}, then connect again.`);
        setAccount(null);
        setAddress(null);
        return;
      }
      const wa = await WalletAccount.connect({ nodeUrl: RPC_URL }, swo);
      // Explicit connect — undo any "previously disconnected" sticky flag so
      // future refreshes silent-reconnect again.
      localStorage.removeItem(DISCONNECTED_FLAG);
      setError(null);
      setAccount(wa);
      setAddress(wa.address);
    } catch (e) {
      console.error("wallet connect failed", e);
    } finally {
      setBusy(false);
    }
  }, []);

  const doDisconnect = useCallback(async () => {
    setBusy(true);
    // Set the sticky flag FIRST — if the user refreshes between this point
    // and the `await disconnect(...)` resolving, the next-mount silent
    // reconnect will still be skipped.
    localStorage.setItem(DISCONNECTED_FLAG, "1");
    try {
      // `clearLastWallet: true` also wipes get-starknet's persisted "last
      // connected wallet" preference. Belt-and-suspenders with the flag above.
      await disconnect({ clearLastWallet: true });
    } catch (e) {
      console.error("wallet disconnect failed", e);
    } finally {
      // Always clear UI state, even if the lib's disconnect throws — the
      // user's intent is "I'm done"; the next connect attempt will re-prompt.
      setAccount(null);
      setAddress(null);
      setError(null);
      setBusy(false);
    }
  }, []);

  return { address, account, busy, error, connect: doConnect, disconnect: doDisconnect };
}
