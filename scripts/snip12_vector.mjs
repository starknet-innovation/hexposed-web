// Computes the SNIP-12 message hash for the operator-auth typed data via
// starknet.js — the gold vector the backend (starknet-core) must match.
import { typedData as td } from "starknet";

const wallet = "0x046e460252f57769cfeb9e82c1426e9a8c253b5b9fdc2b07c27dee8820eebcdf";
const data = {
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
  domain: { name: "Hexposed Automation", version: "1", chainId: "SN_MAIN", revision: "1" },
  message: { action: "automation:set", wallet, nonce: "0x2a", expires_at: "1780000000" },
};
console.log(td.getMessageHash(data, wallet));
