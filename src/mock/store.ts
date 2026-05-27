// In-memory mock of the Hexposed game. Mirrors the contract's scoring + state
// model precisely (stored + count²·k·elapsed; "flush" on disclose / elimination)
// so the UI behaves as it would against the real chain. Five hardcoded players,
// hardcoded addresses + player_ids (no Poseidon dependency in the browser).
//
// `mockApi` (in ./api.ts) wraps this with the same shape as src/lib/api.ts so
// the components don't know they're talking to a fake.

import { addressNibbles } from "../lib/hex";

// ─────────────────────────────────────────────────────────────────────────────
// Fixed simulation data
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Five made-up players. `playerId` is intentionally distinct-looking from
 * `address` so the UI's "abbreviate" logic exercises real-looking values. The
 * player_id is just a stable hex label here — the mock never verifies it
 * against Poseidon(address); the contract's identification check is mocked in
 * `tryIdentify` below by comparing addresses directly.
 *
 * Addresses are valid 252-bit felts (top nibble = 0, 63 nibbles of data).
 */
export interface Seed {
  handle: string;
  address: string;
  playerId: string;
  /** seconds before "now" that this player joined */
  joinedAgoSec: number;
  /** disclosures already on the board (position, value); MUST match the address */
  initialDisclosures: [number, number][];
}

export const SEED_PLAYERS: Seed[] = [
  {
    handle: "Alice",
    address: "0x07f2a8b3c1d495e60f1b8d34a721e80c5d2691f4b73a89e0d156fc283b497e1d",
    playerId: "0x033a24dcf961aede91d2b997da2d2d0958ee9c5c3ae1789d93ee4b31949c185a",
    joinedAgoSec: 600,
    initialDisclosures: [], // computed in init() so they're always consistent
  },
  {
    handle: "Bob",
    address: "0x05a3c6e09f8d4b127a91035e6c4d8a72b9e1f80356c2a4b97e0d381f48a92c1e",
    playerId: "0x011c4d5e2f6a7b8c9d0e1f2a3b4c5d6e7f8091a2b3c4d5e6f70819a2b3c4d5e6",
    joinedAgoSec: 480,
    initialDisclosures: [],
  },
  {
    handle: "Carol",
    address: "0x06b87124e93d05a8c61f4b2d903e7c8a1b04e95f372d68a1c0d54f8b291e34f7",
    playerId: "0x02fedcba0987654321deadbeef0123456789abcdef0123456789abcdef012345",
    joinedAgoSec: 900,
    initialDisclosures: [],
  },
  {
    handle: "Dave",
    address: "0x09c1a52e0f48b7d3691c0a3548fb29ed172e4a86d09b5c3f421d068e7a194f5b",
    playerId: "0x045566778899aabbccddeeff00112233445566778899aabbccddeeff00112233",
    joinedAgoSec: 300,
    initialDisclosures: [],
  },
  {
    handle: "Eve",
    address: "0x048b7d3c6a092f5e1c83d70b29e645a18f37c2d09e6b481fa2c7d953e0816427",
    playerId: "0x0789abcdef0123456789abcdef0123456789abcdef0123456789abcdef012345",
    joinedAgoSec: 720,
    initialDisclosures: [],
  },
];

/**
 * The starting positions each player has disclosed. Listed as
 * `(handle, position)` — the value is derived from the player's address so the
 * mock disclosures are always truthful (matching the contract's invariant).
 */
const STARTING_DISCLOSURES: [string, number][] = [
  ["Alice", 62],
  ["Alice", 50],
  ["Bob", 10],
  ["Bob", 11],
  ["Bob", 35],
  ["Carol", 5],
  ["Eve", 0],
  ["Eve", 1],
  ["Eve", 2],
  ["Eve", 3],
];

const K = 1n;
/**
 * Epoch length in seconds. Drives the threshold-rise cadence — every
 * EPOCH_SECONDS the minimum required disclosure count rises by
 * THRESHOLD_GROWTH_PER_EPOCH. 60s for the demo (the on-chain default is much
 * longer; we want visible movement in a 5-minute play session).
 */
const EPOCH_SECONDS = 60;
const THRESHOLD_GROWTH_PER_EPOCH = 1;

/**
 * Anonymity-set multiplier: total roster = DECOY_RATIO × |SEED_PLAYERS|. With
 * 5 seeded players that's 250 000 addresses, so an undisclosed player starts
 * as "one in 250 000" and each nibble disclosed narrows the candidates by ~16×
 * (so ~5 disclosures shrink the field to roughly one).
 *
 * Decoys are random 252-bit felts generated once at module load — same set
 * across `reset()` so the candidate cloud is stable between simulations. We
 * also keep a parallel `DECOY_NIBS` array of pre-parsed nibble integers so
 * `filterRoster` doesn't re-split/parse 250 k strings every poll. Initial
 * generation runs ~1 s on a modern laptop; memory footprint ~50 MB.
 */
const DECOY_RATIO = 50000;

function genDecoyAddress(): string {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  arr[0] &= 0x0f; // 252-bit felt: top nibble must be 0
  let hex = "0x";
  for (const b of arr) hex += b.toString(16).padStart(2, "0");
  return hex;
}

const DECOY_ADDRESSES: string[] = (() => {
  const n = SEED_PLAYERS.length * DECOY_RATIO - SEED_PLAYERS.length;
  return Array.from({ length: n }, genDecoyAddress);
})();

/** Integer-nibble cache for each decoy address (parallel array to DECOY_ADDRESSES). */
const DECOY_NIBS: Uint8Array[] = DECOY_ADDRESSES.map((addr) => {
  const nibs = addressNibbles(addr);
  const out = new Uint8Array(nibs.length);
  for (let i = 0; i < nibs.length; i++) out[i] = parseInt(nibs[i], 16);
  return out;
});

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

export interface PlayerState {
  handle: string;
  address: string;
  playerId: string;
  /**
   * Ordered list of (position, value) pairs disclosed so far. The bitmap and
   * disclosed_count are derived from this on output — keeping a `Set` /
   * `number` field too would be a second source of truth, and JS's 32-bit
   * bitwise ops + 53-bit number precision corrupt a true 63-bit bitmap.
   */
  disclosures: [number, number][];
  joinedAtMs: number;
  /** Stored (flushed) score; ticks frozen on elimination. */
  storedScore: bigint;
  /** Time the score was last flushed. */
  lastUpdateMs: number;
  status: "active" | "eliminated";
  eliminatedAtMs?: number;
  eliminatorAddress?: string;
  /** 0 = identified, 1 = below threshold (matches the contract's REASON_*). */
  reason?: number;
  finalScore?: bigint;
  /** Address publicly revealed once someone identifies this player. */
  revealedAddress?: string;
}

/** Derived: number of disclosures = `disclosed_count` in the contract. */
export function disclosedCount(p: PlayerState): number {
  return p.disclosures.length;
}
/** Derived: positional bitmap as a JS number (lossy ≥ bit 53 but UI doesn't bitwise it). */
export function bitmapNumber(p: PlayerState): number {
  let b = 0;
  for (const [pos] of p.disclosures) b += Math.pow(2, pos);
  return b;
}

export interface GameState {
  startMs: number;
  /** Minimum required disclosure count; auto-rises every EPOCH_SECONDS. */
  threshold: number;
  /** Wall-clock time (ms) at which the next threshold rise fires. */
  nextThresholdAtMs: number;
  ended: boolean;
  winnerPlayerId: string | null;
}

interface MockState {
  game: GameState;
  players: PlayerState[];
  /** Handle of the "me" the UI shows in PlayerInfo. */
  impersonating: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Store
// ─────────────────────────────────────────────────────────────────────────────

type Listener = (s: MockState) => void;

/**
 * Build a fresh state. `blank=false` (the default) is the "lively spawn" used
 * at module load: seed disclosures applied + players joined a few minutes ago.
 * `blank=true` is what `reset()` uses — every player starts with no
 * disclosures, score 0, joined "right now".
 */
function initialState(blank = false): MockState {
  const now = Date.now();
  const players: PlayerState[] = SEED_PLAYERS.map((s) => {
    const joinedMs = blank ? now : now - s.joinedAgoSec * 1000;
    return {
      handle: s.handle,
      address: s.address,
      playerId: s.playerId,
      disclosures: [],
      joinedAtMs: joinedMs,
      storedScore: 0n,
      lastUpdateMs: joinedMs,
      status: "active",
    };
  });

  if (!blank) {
    // Apply the seed disclosures in the same order, so the lazy-flush math
    // matches what would have happened on chain.
    for (const [handle, position] of STARTING_DISCLOSURES) {
      const p = players.find((x) => x.handle === handle)!;
      const value = parseInt(addressNibbles(p.address)[position], 16);
      applyDisclose(p, [[position, value]], p.joinedAtMs + 60_000 * (p.disclosures.length + 1));
    }
  }

  return {
    game: {
      startMs: blank ? now : now - 86_400_000,
      threshold: 0,
      nextThresholdAtMs: now + EPOCH_SECONDS * 1000,
      ended: false,
      winnerPlayerId: null,
    },
    players,
    impersonating: "Alice",
  };
}

let state: MockState = initialState();
let version = 0;
const listeners = new Set<Listener>();

function bump() {
  version++;
  for (const l of listeners) l(state);
}

// ── Auto threshold rise ───────────────────────────────────────────────────────
//
// A single timer drives the every-EPOCH_SECONDS threshold rise. Manual and
// automatic advances share the same path (`advanceThreshold`); each call
// reschedules the next rise relative to "now", so a manual click also resets
// the visible countdown. `reset()` re-arms.

let thresholdTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleNextThresholdRise() {
  if (thresholdTimer !== undefined) clearTimeout(thresholdTimer);
  const delay = Math.max(0, state.game.nextThresholdAtMs - Date.now());
  thresholdTimer = setTimeout(() => mockStore.advanceThreshold(), delay);
}

export const mockStore = {
  /** Read-only snapshot — DO NOT mutate. */
  get(): MockState {
    return state;
  },
  /** Monotonic counter increments on every change; use as a polling-hook dep. */
  version(): number {
    return version;
  },
  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  // ── Admin actions ─────────────────────────────────────────────────────────

  reset() {
    state = initialState(true);
    bump();
    scheduleNextThresholdRise();
  },

  setImpersonating(handle: string) {
    if (state.players.some((p) => p.handle === handle)) {
      state = { ...state, impersonating: handle };
      bump();
    }
  },

  /**
   * Increment the threshold and eliminate anyone now below it. Matches the
   * contract's flow: `_flush_score` then `_eliminate(reason=1)`. Called both
   * by the auto-timer (every EPOCH_SECONDS) and by the AdminBar's manual
   * advance; either way it resets `nextThresholdAtMs` and the timer so the
   * UI countdown stays in sync with the next actual rise.
   */
  advanceThreshold() {
    const t = state.game.threshold + 1;
    const now = Date.now();
    const players = state.players.map((p) => {
      if (p.status !== "active") return p;
      if (disclosedCount(p) >= t) return p;
      // Below threshold → eliminate.
      const flushed = flushScore(p, now);
      return {
        ...flushed,
        status: "eliminated" as const,
        eliminatedAtMs: now,
        reason: 1,
        finalScore: flushed.storedScore,
      };
    });
    state = {
      ...state,
      game: {
        ...state.game,
        threshold: t,
        nextThresholdAtMs: now + EPOCH_SECONDS * 1000,
      },
      players,
    };
    bump();
    scheduleNextThresholdRise();
  },

  // ── Game actions (driven by the UI's buttons) ─────────────────────────────

  /** "Me" discloses one or more positions. Values come from the address (truthful). */
  disclose(handle: string, positions: number[]) {
    const now = Date.now();
    const players = state.players.map((p) => {
      if (p.handle !== handle || p.status !== "active") return p;
      const known = new Set(p.disclosures.map(([pos]) => pos));
      const pairs: [number, number][] = [];
      for (const pos of positions) {
        if (known.has(pos)) continue;
        const value = parseInt(addressNibbles(p.address)[pos], 16);
        pairs.push([pos, value]);
      }
      if (pairs.length === 0) return p;
      const next = { ...p };
      applyDisclose(next, pairs, now);
      return next;
    });
    state = { ...state, players };
    bump();
  },

  /**
   * Check whether `claimedAddress` is the target's true address — i.e. would
   * the on-chain `identify_player(claimed, player_id)` succeed.
   */
  tryIdentify(targetPlayerId: string, claimedAddress: string): boolean {
    const target = state.players.find((p) => p.playerId === targetPlayerId);
    if (!target || target.status !== "active") return false;
    return target.address.toLowerCase() === claimedAddress.toLowerCase();
  },

  /** Actually eliminate `target` after a successful identify. */
  eliminateByIdentify(targetPlayerId: string, eliminatorAddress: string) {
    const now = Date.now();
    const players = state.players.map((p) => {
      if (p.playerId !== targetPlayerId || p.status !== "active") return p;
      const flushed = flushScore(p, now);
      return {
        ...flushed,
        status: "eliminated" as const,
        eliminatedAtMs: now,
        eliminatorAddress,
        reason: 0,
        finalScore: flushed.storedScore,
        revealedAddress: p.address,
      };
    });
    // Game ends if exactly one active player remains.
    let game = state.game;
    const active = players.filter((p) => p.status === "active");
    if (active.length === 1 && !game.ended) {
      game = { ...game, ended: true, winnerPlayerId: active[0].playerId };
    }
    state = { ...state, players, game };
    bump();
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Pure helpers (mirroring the contract's scoring)
// ─────────────────────────────────────────────────────────────────────────────

function flushScore(p: PlayerState, nowMs: number): PlayerState {
  if (p.status !== "active") return p;
  if (nowMs <= p.lastUpdateMs) return p;
  const elapsed = BigInt(Math.floor((nowMs - p.lastUpdateMs) / 1000));
  const c = BigInt(disclosedCount(p));
  const pending = c * c * K * elapsed;
  return {
    ...p,
    storedScore: p.storedScore + pending,
    lastUpdateMs: nowMs,
  };
}

/** Mutates `p` in place — flushes, then records the new disclosures. */
function applyDisclose(p: PlayerState, pairs: [number, number][], ts: number) {
  const flushed = flushScore(p, ts);
  p.storedScore = flushed.storedScore;
  p.lastUpdateMs = flushed.lastUpdateMs;
  const known = new Set(p.disclosures.map(([pos]) => pos));
  for (const [pos, val] of pairs) {
    if (known.has(pos)) continue;
    p.disclosures.push([pos, val]);
    known.add(pos);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Derived getters (used by mock/api.ts)
// ─────────────────────────────────────────────────────────────────────────────

/** Live score at the given wall-clock time (no mutation). */
export function liveScore(p: PlayerState, nowMs: number): bigint {
  if (p.status !== "active") return p.finalScore ?? p.storedScore;
  const elapsed = BigInt(Math.floor((nowMs - p.lastUpdateMs) / 1000));
  const c = BigInt(disclosedCount(p));
  return p.storedScore + c * c * K * elapsed;
}

/**
 * All addresses in the roster matching every (pos, val) in `pairs`. Hot path
 * with the 5 000× decoy pool: uses the precomputed `DECOY_NIBS` cache and a
 * manual loop with early-exit so we skip the per-address `addressNibbles`
 * split + `parseInt` on every poll.
 */
export function filterRoster(pairs: [number, number][]): string[] {
  const out: string[] = [];
  for (const p of state.players) {
    const nibs = addressNibbles(p.address);
    let ok = true;
    for (const [pos, val] of pairs) {
      if (parseInt(nibs[pos], 16) !== val) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(p.address);
  }
  for (let i = 0; i < DECOY_ADDRESSES.length; i++) {
    const arr = DECOY_NIBS[i];
    let ok = true;
    for (const [pos, val] of pairs) {
      if (arr[pos] !== val) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(DECOY_ADDRESSES[i]);
  }
  return out;
}

// Kick off the threshold timer on module load. `reset()` re-arms it; manual
// advances reschedule via `scheduleNextThresholdRise` in `advanceThreshold`.
scheduleNextThresholdRise();

export { K as MOCK_K, EPOCH_SECONDS, THRESHOLD_GROWTH_PER_EPOCH };
