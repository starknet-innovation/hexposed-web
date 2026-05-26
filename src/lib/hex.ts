// Hex / nibble helpers for the address grid display.

/**
 * Split a Starknet address into its 63 nibbles (most-significant first).
 * Mirrors the contract's indexing: position 0 = MSB of 63 nibbles, position 62
 * = LSB. The address is padded to 64 hex chars; we drop the top nibble (always
 * 0 for a 252-bit felt) and keep the remaining 63.
 */
export function addressNibbles(hex0x: string): string[] {
  let h = hex0x.toLowerCase().replace(/^0x/, "");
  if (h.length > 64) h = h.slice(-64);
  h = h.padStart(64, "0");
  // 64 nibbles total; the felt is 252 bits → top nibble is always 0; drop it.
  // The remaining 63 nibbles map directly to positions 0..62 (MSB first).
  return h.slice(1).split("");
}

/** Abbreviate a long hex value (`0x33a2…185a`). */
export function abbrev(hex0x: string, head = 6, tail = 4): string {
  const h = hex0x.startsWith("0x") ? hex0x : `0x${hex0x}`;
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, 2 + head)}…${h.slice(-tail)}`;
}

/** "1234" → "1 234" with thin-space grouping for big point counts. */
export function fmtNum(n: bigint | number | string): string {
  const s = typeof n === "bigint" ? n.toString() : n.toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
