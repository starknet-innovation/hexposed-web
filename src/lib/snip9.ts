// SNIP-9 OutsideExecution-v3 — typed-data builder for the wallet.signMessage
// step in the V0 wallet-in-proof join flow.
//
// The user signs an OutsideExecution payload whose only inner call is
// `game.prove_join(secret)`. The signature lets the relayer broadcast an
// outer invoke that dispatches into `wallet.__execute_from_outside_v3(payload,
// signature)`, which validates the user signature and runs the inner call
// with `get_caller_address = user_wallet`. The SNIP-36 prover then commits
// to (player_id, wallet) in the proof.

import { hash, outsideExecution, type TypedData } from "starknet";

/**
 * Selector for an entrypoint name. Uses starknet.js's keccak-based helper
 * so we match what the wallet computes when verifying the inner call.
 */
function selectorFromName(name: string): string {
  return hash.getSelectorFromName(name);
}

interface BuildArgs {
  /** Address allowed to broadcast the outer invoke (the relayer). */
  caller: string;
  /** Per-(wallet, nonce) replay guard; random felt is fine. */
  nonce: string;
  /** Unix seconds. Tx invalid until this moment. */
  executeAfter: number;
  /** Unix seconds. Tx invalid after this moment. */
  executeBefore: number;
  /** Game contract address. */
  gameContract: string;
  /** The player's 252-bit `secret` (hex, below the Stark prime). */
  secret: string;
  /** Chain id short-string, e.g. `"SN_MAIN"` or `"SN_SEPOLIA"`. */
  chainId: string;
  /** SNIP-9 version the wallet speaks: `"2"` (revision-1 typed data, modern
   * Argent/Braavos) or `"1"` (revision-0, older account classes). Determines
   * both the SNIP-12 hash the wallet signs and the entrypoint the backend calls.
   * Detect it with {@link detectSnip9Version}. */
  version: "1" | "2";
}

/**
 * Build the typed-data object you pass to `wallet.signMessage(...)`.
 *
 * Delegates to starknet.js's canonical `outsideExecution.getTypedData` (SNIP-9
 * v2 / SNIP-12 revision 1) rather than hand-rolling the shape. Wallets
 * (Argent/Braavos) pre-validate a `signMessage` whose domain is
 * `Account.execute_from_outside` against this exact schema before they'll
 * sign; a hand-rolled version that drifts even slightly (e.g. `u128`
 * timestamps emitted as quoted strings instead of numbers) is rejected with
 * "invalid typed data for outside execution". Using the library builder keeps
 * us byte-identical to what the wallet expects, and tracks future changes.
 */
export function buildOutsideExecutionTypedData(args: BuildArgs): TypedData {
  return outsideExecution.getTypedData(
    args.chainId,
    {
      caller: args.caller,
      execute_after: args.executeAfter,
      execute_before: args.executeBefore,
    },
    args.nonce,
    [
      {
        contractAddress: args.gameContract,
        entrypoint: "prove_join",
        calldata: [args.secret],
      },
    ],
    args.version,
  );
}

/**
 * Detect which SNIP-9 OutsideExecution version the connected account supports,
 * via SNIP-5 `supports_interface` (starknet.js's `getSnip9Version` does the
 * interface-id checks for us). Returns `"2"` or `"1"`.
 *
 * Older Argent revisions expose only `execute_from_outside` (v1), not
 * `execute_from_outside_v2`; signing/calling v2 against them reverts with
 * ENTRYPOINT_NOT_FOUND. If detection itself fails (a legacy account without
 * SNIP-5), we fall back to the common `"2"`; an account that explicitly
 * supports neither throws so the UI can show a clear message.
 */
export async function detectSnip9Version(account: {
  getSnip9Version: () => Promise<string>;
}): Promise<"1" | "2"> {
  let v: string;
  try {
    v = await account.getSnip9Version();
  } catch {
    return "2"; // SNIP-5 unavailable — assume the modern default
  }
  if (v === "1") return "1";
  if (v === "2") return "2";
  // OutsideExecutionVersion.UNSUPPORTED ("0").
  throw new Error(
    "This wallet doesn't support gasless joins (SNIP-9 outside execution). Try Argent or Braavos.",
  );
}

/** Wire-shape mirror of the backend's OutsideExecutionDto. */
export interface OutsideExecutionWire {
  caller: string;
  nonce: string;
  execute_after: number;
  execute_before: number;
  calls: Array<{ to: string; selector: string; calldata: string[] }>;
}

/**
 * Same content as the typed-data `message`, but in the snake-case shape the
 * backend (`POST /v1/join`) expects. Computed alongside the typed data so the
 * two never drift.
 */
export function outsideExecutionToWire(args: Omit<BuildArgs, "version">): OutsideExecutionWire {
  return {
    caller: args.caller,
    nonce: args.nonce,
    execute_after: args.executeAfter,
    execute_before: args.executeBefore,
    calls: [
      {
        to: args.gameContract,
        selector: selectorFromName("prove_join"),
        calldata: [args.secret],
      },
    ],
  };
}

/**
 * Generate a uniform random 251-bit felt safely below the Stark prime
 * (`bytes[0] &= 0x07`, same trick as the FE's old signature-derived path).
 * Returns lowercase hex with the `0x` prefix.
 */
export function generateRandomSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  bytes[0] &= 0x07; // strictly below the Stark prime
  let hex = "0x";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/** Random 252-bit felt for use as the SNIP-9 nonce. */
export function randomNonce(): string {
  return generateRandomSecret();
}
