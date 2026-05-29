// Registration utilities — turn a connected wallet into a per-round identity.
//
// Flow:
//   1. `signRegistration(account, walletAddress, round)` prompts the wallet
//      to sign a SNIP-12 typed message ("I am user 0x… and I register for
//      round X"). The wallet shows the structured fields; the user approves.
//   2. `deriveAddressFromSignature(sig)` SHA-256s the signature and masks to
//      252 bits → that hash becomes the user's secret round identity (the
//      thing other players must guess via disclosures).
//
// The anonymity-set decoys are NOT minted per-user — the mock generates the
// round's decoy pool at module load and shares it across all rounds; see
// src/mock/store.ts.
//
// Determinism note: Starknet wallets sign with non-deterministic ECDSA, so
// re-signing the same message produces a different (r, s) — and therefore a
// different derived address. Keep the registration in memory once obtained
// (a page refresh = new identity); we don't try to recover it cross-session.

import { constants } from "starknet";
import type { WalletAccount } from "starknet";

interface TypedDataMessage {
  domain: {
    name: string;
    version: string;
    chainId: string;
    revision: string;
  };
  primaryType: string;
  types: Record<string, Array<{ name: string; type: string }>>;
  message: Record<string, string>;
}

function buildRegistrationMessage(
  walletAddress: string,
  roundNumber: number,
  chainId: string,
): TypedDataMessage {
  return {
    domain: {
      name: "Hexposed",
      version: "1",
      chainId,
      revision: "1",
    },
    primaryType: "Registration",
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      Registration: [
        { name: "user", type: "ContractAddress" },
        { name: "round", type: "u128" },
        { name: "statement", type: "shortstring" },
      ],
    },
    message: {
      user: walletAddress,
      round: roundNumber.toString(),
      statement: "I register for this round",
    },
  };
}

/**
 * Prompt the wallet to sign the registration message. Returns the signature
 * as an array of decimal-string felts, normalising the shape across the
 * possible return values of starknet.js's `signMessage`.
 */
export async function signRegistration(
  account: WalletAccount,
  walletAddress: string,
  roundNumber: number,
): Promise<string[]> {
  let chainId: string;
  try {
    // starknet.js `WalletAccount` exposes getChainId at runtime but the
    // current types don't declare it; the throw branch covers wallets that
    // legitimately don't implement it.
    const a = account as unknown as { getChainId: () => Promise<string> };
    chainId = await a.getChainId();
  } catch {
    chainId = constants.StarknetChainId.SN_MAIN;
  }
  const msg = buildRegistrationMessage(walletAddress, roundNumber, chainId);
  const sig = (await account.signMessage(msg)) as unknown;
  // `signMessage` can return: plain felt[] | {r,s} | {signature: felt[]}.
  if (Array.isArray(sig)) return sig.map((x) => x.toString());
  if (typeof sig === "object" && sig !== null) {
    const obj = sig as { r?: unknown; s?: unknown; signature?: unknown };
    if (Array.isArray(obj.signature)) return obj.signature.map((x) => String(x));
    if (obj.r !== undefined && obj.s !== undefined) {
      return [String(obj.r), String(obj.s)];
    }
  }
  throw new Error("Unexpected signature shape returned by wallet");
}

/**
 * SHA-256 the signature into a hex felt safely inside the Stark field.
 * Deterministic for a given signature; not deterministic across re-signs.
 *
 * Note on the mask: the Stark prime is `2^251 + 17·2^192 + 1` (≈ `0x080…001`).
 * Masking the top byte to `0x0f` (252 bits) still admits values from `0x08…`
 * to `0x0f…` that overflow the field — roughly half of SHA-256 outputs.
 * Masking to `0x07` (251 bits) guarantees the value is strictly below the
 * prime at the cost of one bit of entropy (251 bits remain — fine for V0).
 */
export async function deriveAddressFromSignature(sig: string[]): Promise<string> {
  const enc = new TextEncoder().encode(sig.join("|"));
  const hashBuf = await crypto.subtle.digest("SHA-256", enc);
  const bytes = new Uint8Array(hashBuf);
  bytes[0] &= 0x07; // strictly below the Stark prime
  let hex = "0x";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

