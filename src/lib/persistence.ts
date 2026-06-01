// V0 registration persistence. Survives page refreshes so a user who
// joined doesn't lose their disclose key (the `secret`) on reload.
//
// Security caveat (documented elsewhere too): anything that can read
// this origin's localStorage can play as you for the rest of the round.
// Acceptable for the casual demo; not OK if stakes attach.

import { computePlayerId } from "./poseidon";

const PREFIX = "hexposed.registration.";

export interface StoredRegistration {
  walletAddress: string;
  /** Hex felt, the disclose key. */
  secret: string;
  /** `poseidon([secret])`, cached so we don't recompute on every read. */
  playerId: string;
  /** Factory address active at registration time — if it changes we drop. */
  factoryAddress: string;
  /** Round number registered for. */
  roundNumber: number;
  /** Gateway-accepted tx hash for the on-chain join. */
  joinTxHash: string;
  /** Unix seconds. */
  joinedAt: number;
  /**
   * True once the join has been observed ACTIVE on-chain. The secret is
   * persisted before confirmation (so a mid-flight tab close doesn't lose the
   * disclose key), but the UI must not treat the player as registered — i.e.
   * must not show the disclosure screen — until this is true. Optional for
   * backward-compat with entries written before this field existed (treated
   * as unconfirmed → re-verified on load).
   */
  confirmed?: boolean;
}

// Keyed by (wallet, round) so a player can hold an independent registration in
// every round they've joined — essential now that several rounds can be open
// at once. (Previously keyed by wallet alone, which made a new round's
// registration clobber the previous round's.)
function key(walletAddress: string, roundNumber: number): string {
  return `${PREFIX}${walletAddress.trim().toLowerCase()}.${roundNumber}`;
}

/** Legacy (pre-multi-round) key — one entry per wallet. Read once for migration. */
function legacyKey(walletAddress: string): string {
  return PREFIX + walletAddress.trim().toLowerCase();
}

/**
 * Migrate a pre-multi-round entry (keyed by wallet alone) to the per-round key,
 * if one exists for this round. Preserves the disclose `secret` of a player who
 * registered before the key change. Returns the migrated entry or null.
 */
function migrateLegacy(walletAddress: string, roundNumber: number): StoredRegistration | null {
  try {
    const raw = localStorage.getItem(legacyKey(walletAddress));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRegistration;
    if (parsed.roundNumber !== roundNumber) return null; // belongs to another round
    localStorage.setItem(key(walletAddress, roundNumber), raw);
    localStorage.removeItem(legacyKey(walletAddress));
    return parsed;
  } catch {
    return null;
  }
}

export function loadRegistration(
  walletAddress: string,
  roundNumber: number,
): StoredRegistration | null {
  try {
    let raw = localStorage.getItem(key(walletAddress, roundNumber));
    if (!raw) {
      // Fall back to migrating a legacy wallet-only entry for this round.
      const migrated = migrateLegacy(walletAddress, roundNumber);
      if (migrated) raw = JSON.stringify(migrated);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRegistration;
    if (
      !parsed.walletAddress ||
      !parsed.secret ||
      !parsed.playerId ||
      !parsed.factoryAddress ||
      typeof parsed.roundNumber !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveRegistration(reg: StoredRegistration): void {
  try {
    localStorage.setItem(key(reg.walletAddress, reg.roundNumber), JSON.stringify(reg));
  } catch {
    // localStorage can fail (quota, private mode). Non-fatal — the round
    // works without persistence; refresh just falls back to read-only.
  }
}

export function clearRegistration(walletAddress: string, roundNumber: number): void {
  try {
    localStorage.removeItem(key(walletAddress, roundNumber));
  } catch {
    // ignore
  }
}

/**
 * Returns the stored registration if it matches the current factory + round,
 * otherwise null. Use this on mount to decide whether to hydrate "active"
 * state, "read-only" state, or show the register prompt.
 */
export function findMatchingRegistration(
  walletAddress: string,
  factoryAddress: string,
  currentRound: number,
): StoredRegistration | null {
  const r = loadRegistration(walletAddress, currentRound);
  if (!r) return null;
  if (r.factoryAddress.toLowerCase() !== factoryAddress.toLowerCase()) return null;
  if (r.roundNumber !== currentRound) return null;
  // Sanity: the cached playerId must round-trip from the cached secret.
  // Cheap; catches a corrupted store.
  if (computePlayerId(r.secret) !== r.playerId) return null;
  return r;
}
