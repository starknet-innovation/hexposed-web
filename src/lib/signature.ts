// Normalise a wallet's signature into an array of hex felts. Wallets return
// signature components as bigints / decimal strings or as `{r,s}` / `{signature}`
// objects; the backend parses every felt with `Felt::from_hex`, so we
// canonicalise whatever shape the wallet hands back to `0x…`.

function toHexFelt(x: unknown): string {
  return "0x" + BigInt(x as string | number | bigint).toString(16);
}

export function normaliseSignature(sig: unknown): string[] {
  if (Array.isArray(sig)) return sig.map(toHexFelt);
  if (typeof sig === "object" && sig !== null) {
    const o = sig as { r?: unknown; s?: unknown; signature?: unknown };
    if (Array.isArray(o.signature)) return o.signature.map(toHexFelt);
    if (o.r !== undefined && o.s !== undefined) return [toHexFelt(o.r), toHexFelt(o.s)];
  }
  throw new Error("unexpected signature shape from wallet");
}
