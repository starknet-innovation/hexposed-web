// SNIP-9 OutsideExecution-v3 — typed-data builder for the wallet.signMessage
// step in the V0 wallet-in-proof join flow.
//
// The user signs an OutsideExecution payload whose only inner call is
// `game.prove_join(secret)`. The signature lets the relayer broadcast an
// outer invoke that dispatches into `wallet.__execute_from_outside_v3(payload,
// signature)`, which validates the user signature and runs the inner call
// with `get_caller_address = user_wallet`. The SNIP-36 prover then commits
// to (player_id, wallet) in the proof.

import { hash, type TypedData } from "starknet";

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
}

/**
 * Build the typed-data object you pass to `wallet.signMessage(...)`. The
 * shape matches Argent/Braavos's SNIP-9 v3 OutsideExecution validator
 * (`name: 'Account.execute_from_outside'`, `version: '2'`, `revision: '1'`).
 */
export function buildOutsideExecutionTypedData(args: BuildArgs): TypedData {
  return {
    domain: {
      name: "Account.execute_from_outside",
      version: "2",
      chainId: args.chainId,
      revision: "1",
    },
    primaryType: "OutsideExecution",
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      OutsideExecution: [
        { name: "Caller", type: "ContractAddress" },
        { name: "Nonce", type: "felt" },
        { name: "Execute After", type: "u128" },
        { name: "Execute Before", type: "u128" },
        { name: "Calls", type: "Call*" },
      ],
      Call: [
        { name: "To", type: "ContractAddress" },
        { name: "Selector", type: "selector" },
        { name: "Calldata", type: "felt*" },
      ],
    },
    message: {
      Caller: args.caller,
      Nonce: args.nonce,
      "Execute After": String(args.executeAfter),
      "Execute Before": String(args.executeBefore),
      Calls: [
        {
          To: args.gameContract,
          Selector: selectorFromName("prove_join"),
          Calldata: [args.secret],
        },
      ],
    },
  };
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
export function outsideExecutionToWire(args: BuildArgs): OutsideExecutionWire {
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
