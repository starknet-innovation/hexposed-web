// Operator wallet-signature authorization for the automation admin actions.
//
// Instead of typing the OPERATOR_TOKEN, an operator signs a short-lived SNIP-12
// message with their wallet. The backend (src/operator_auth.rs) recomputes the
// SAME message hash with starknet-core, verifies it against the account's
// is_valid_signature, and checks the wallet is in the on-chain operator set.
//
// The typed-data structure here MUST stay byte-identical to the backend's
// `auth_typed_data` (and the chain id below must match its DOMAIN_CHAIN_ID),
// or the hashes won't match and verification fails. A Rust unit test pins the
// hash against starknet.js (see hexposed-backend/src/operator_auth.rs).

import type { TypedData, WalletAccount } from "starknet";

/** Must match backend `operator_auth::DOMAIN_CHAIN_ID`. V0 is mainnet-only. */
const CHAIN_ID = "SN_MAIN";
/** How long a signed authorization stays valid (backend caps this at 600s). */
const TTL_SECS = 300;

/** Wire shape sent to the backend (mirrors `operator_auth::OperatorAuth`). */
export interface OperatorAuthPayload {
  wallet: string;
  action: string;
  nonce: string;
  expires_at: number;
  signature: string[];
}

function randomFelt(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  b[0] &= 0x07; // strictly below the Stark prime
  let hex = "0x";
  for (const x of b) hex += x.toString(16).padStart(2, "0");
  return hex;
}

function authTypedData(
  action: string,
  wallet: string,
  nonce: string,
  expiresAt: number,
): TypedData {
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      Authorization: [
        { name: "action", type: "shortstring" },
        { name: "wallet", type: "ContractAddress" },
        { name: "nonce", type: "felt" },
        { name: "expires_at", type: "u128" },
      ],
    },
    primaryType: "Authorization",
    domain: { name: "Hexposed Automation", version: "1", chainId: CHAIN_ID, revision: "1" },
    message: { action, wallet, nonce, expires_at: expiresAt.toString() },
  };
}

function toHexFelt(x: unknown): string {
  return "0x" + BigInt(x as string | number | bigint).toString(16);
}

function normaliseSignature(sig: unknown): string[] {
  if (Array.isArray(sig)) return sig.map(toHexFelt);
  if (typeof sig === "object" && sig !== null) {
    const o = sig as { r?: unknown; s?: unknown; signature?: unknown };
    if (Array.isArray(o.signature)) return o.signature.map(toHexFelt);
    if (o.r !== undefined && o.s !== undefined) return [toHexFelt(o.r), toHexFelt(o.s)];
  }
  throw new Error("unexpected signature shape from wallet");
}

/**
 * Prompt the operator's wallet to sign an authorization for `action`
 * (`"automation:set"` | `"automation:resume"`). Returns the payload to POST.
 */
export async function signOperatorAuth(
  account: WalletAccount,
  wallet: string,
  action: string,
): Promise<OperatorAuthPayload> {
  const nonce = randomFelt();
  const expiresAt = Math.floor(Date.now() / 1000) + TTL_SECS;
  const rawSig = (await account.signMessage(authTypedData(action, wallet, nonce, expiresAt))) as unknown;
  return { wallet, action, nonce, expires_at: expiresAt, signature: normaliseSignature(rawSig) };
}
