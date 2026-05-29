// Compute `player_id = Poseidon([secret])` client-side.
//
// Mirrors `_player_id(secret)` on the contract (`game.cairo:InternalImpl`)
// so the FE can derive player_id from a stored secret without a backend
// round-trip, e.g. when hydrating localStorage on page load.

import { hash, num } from "starknet";

/**
 * `player_id = Poseidon([secret])`. Output is lowercase hex with the
 * `0x` prefix, padded to match starknet.js's normalised felt format.
 */
export function computePlayerId(secretHex: string): string {
  const v = hash.computePoseidonHashOnElements([num.toBigInt(secretHex)]);
  return num.toHex(v).toLowerCase();
}
