// Shared transaction-confirmation polling, used by every write path
// (register/join, disclose, snipe, knock-out). Polls `/v1/tx/:hash` until the
// tx is at least pre-confirmed, reverts, or the timeout elapses.

import { api } from "./api";

export interface TxOutcome {
  /** At least pre-confirmed (PRE_CONFIRMED / ACCEPTED_ON_L2 / L1) and not reverted. */
  confirmed: boolean;
  /** Reverted on-chain (e.g. 'Join window closed'). */
  reverted: boolean;
  /** Revert reason when `reverted`, else null. */
  reason: string | null;
}

/**
 * Poll a tx's status until it (pre)confirms, reverts, or `timeoutMs` elapses.
 * Pre-confirmation is much faster than full L2 inclusion; polling the tx (vs a
 * player read) also surfaces an on-chain revert so callers can show a reason.
 * Transient read errors (or a not-yet-surfaced hash) are swallowed and retried.
 */
export async function pollTxStatus(
  hash: string,
  timeoutMs = 120_000,
  intervalMs = 2_000,
): Promise<TxOutcome> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const s = await api.txStatus(hash);
      if (s.reverted) return { confirmed: false, reverted: true, reason: s.failure_reason };
      if (s.confirmed) return { confirmed: true, reverted: false, reason: null };
    } catch {
      // transient read error (or hash not surfaced yet) — keep polling.
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { confirmed: false, reverted: false, reason: null };
}

/** One-line summary of a contract revert reason: prefer its felt-encoded assert
 * string (e.g. 'Join window closed'), else a trimmed first line. */
export function shortReason(reason: string | null): string {
  if (!reason) return "unknown reason";
  const m = reason.match(/'([^']+)'/);
  return m ? m[1] : reason.split("\n")[0].slice(0, 120);
}
