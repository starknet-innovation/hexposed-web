// Registration utilities — turn a connected wallet into a per-round identity.
//
// Flow:
//   1. `signRegistration(account, walletAddress, round)` prompts the wallet
//      to sign a SNIP-12 typed message ("I am user 0x… and I register for
//      round X"). The wallet shows the structured fields; the user approves.
//   2. `deriveAddressFromSignature(sig)` SHA-256s the signature and masks to
//      252 bits → that hash becomes the user's secret round identity (the
//      thing other players must guess via disclosures).
//   3. `generateSeededDecoys(addressHex, n)` uses the derived address to seed
//      xoshiro256** and emits `n` deterministic 252-bit decoy felts. These
//      pad the anonymity set for the registered round.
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
    chainId = await account.getChainId();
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
 * SHA-256 the signature into a 252-bit hex address (top nibble masked to 0).
 * Deterministic for a given signature; not deterministic across re-signs.
 */
export async function deriveAddressFromSignature(sig: string[]): Promise<string> {
  const enc = new TextEncoder().encode(sig.join("|"));
  const hashBuf = await crypto.subtle.digest("SHA-256", enc);
  const bytes = new Uint8Array(hashBuf);
  bytes[0] &= 0x0f; // 252-bit felt: top nibble = 0
  let hex = "0x";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Deterministically generate `count` decoy addresses, seeded by `seedHex`.
 * xoshiro256** for speed; four 64-bit pulls per decoy, masked to 252 bits.
 *
 * 50 000 decoys × 4 pulls × cheap BigInt ops runs ~150 ms in a modern browser.
 */
export function generateSeededDecoys(seedHex: string, count: number): string[] {
  const seed = BigInt(seedHex);
  const rng = xoshiro256ss(seed);
  const out: string[] = [];
  const MASK_252 = (1n << 252n) - 1n;
  for (let i = 0; i < count; i++) {
    let v = rng();
    v = (v << 64n) | rng();
    v = (v << 64n) | rng();
    v = (v << 64n) | rng();
    v &= MASK_252;
    out.push("0x" + v.toString(16).padStart(63, "0"));
  }
  return out;
}

// ── PRNG internals ────────────────────────────────────────────────────────────

const MASK_64 = (1n << 64n) - 1n;

function rotl(x: bigint, k: bigint): bigint {
  return ((x << k) | (x >> (64n - k))) & MASK_64;
}

/** splitmix64 — used to expand a single seed into the 4 state words for xoshiro. */
function splitmix64(seedIn: bigint): () => bigint {
  let z = seedIn & MASK_64;
  return () => {
    z = (z + 0x9e3779b97f4a7c15n) & MASK_64;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
    return (z ^ (z >> 31n)) & MASK_64;
  };
}

/** xoshiro256** PRNG. Fast, statistically excellent for non-cryptographic use. */
function xoshiro256ss(seed: bigint): () => bigint {
  const sm = splitmix64(seed);
  let s0 = sm();
  let s1 = sm();
  let s2 = sm();
  let s3 = sm();
  return () => {
    const result = (rotl((s1 * 5n) & MASK_64, 7n) * 9n) & MASK_64;
    const t = (s1 << 17n) & MASK_64;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 45n);
    return result;
  };
}
