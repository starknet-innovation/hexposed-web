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
 * THRESHOLD_GROWTH_PER_EPOCH. 180s = 3 min, paired with the 30-min round
 * length below so a typical round sees the threshold rise 0 → 10.
 */
const EPOCH_SECONDS = 180;
const THRESHOLD_GROWTH_PER_EPOCH = 1;

/**
 * Round length in seconds. After this much wall-clock time a new round
 * auto-starts (blank slate, threshold back to 0). Fixed cadence — if a
 * winner emerges naturally before the timer expires, the "Game finished"
 * state is held until the round's 30-min mark, then the next round begins.
 */
const ROUND_DURATION_SECONDS = 30 * 60;

/**
 * Anonymity-set multiplier: total roster = DECOY_RATIO × |SEED_PLAYERS|. With
 * 5 seeded players that's 1 000 000 addresses, so an undisclosed player
 * starts as "one in 1 000 000" and each nibble disclosed narrows the
 * candidates by ~16× (so ~5 disclosures shrink the field to roughly four).
 *
 * Decoys are random 252-bit felts generated once at module load — same set
 * across `reset()` so the candidate cloud is stable between simulations. We
 * also keep a parallel `DECOY_NIBS` array of pre-parsed nibble integers so
 * `filterRoster` doesn't re-split/parse 1 M strings every poll. Initial
 * generation runs ~3–4 s on a modern laptop; memory footprint ~200 MB.
 */
const DECOY_RATIO = 200000;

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

/**
 * Current anonymity-set size for the active round. Dynamic because the
 * wallet-registered player brings 50 k user-seeded decoys with them when
 * active — so the "You were one in X" copy is accurate whether or not
 * someone has registered.
 */
export function currentRosterSize(): number {
  return state.players.length + DECOY_ADDRESSES.length + userDecoyAddresses.length;
}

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
  /** Wall-clock time (ms) at which this round auto-restarts into a new blank game. */
  roundEndsAtMs: number;
  /** 1-based round counter; bumps on every `restartRound`, resets to 1 on `reset`. */
  roundNumber: number;
  ended: boolean;
  winnerPlayerId: string | null;
}

interface MockState {
  game: GameState;
  /**
   * All active player slots — 5 seeded mocks + at most one wallet-registered
   * player (when their round is the current round). The registered player is
   * appended via `activateRegisteredPlayer()`; on the next `restartRound` it
   * is dropped unless a fresh `pendingRegistration` matches the new round.
   */
  players: PlayerState[];
  /** Handle of the "me" the UI shows in PlayerInfo. */
  impersonating: string;
}

/**
 * In-memory queue of "I'll join the round numbered `forRound`" — set by the
 * wallet-registration flow and consumed by `restartRound` (or activated
 * immediately when `forRound` equals the current round). Module-scope rather
 * than in MockState because the decoy array is large and we don't want it
 * traversed by React renders.
 */
interface PendingRegistration {
  walletAddress: string;
  derivedAddress: string;
  forRound: number;
  /** 50 000 deterministic decoy addresses seeded by `derivedAddress`. */
  decoys: string[];
}

let pendingRegistration: PendingRegistration | null = null;

/** User-seeded decoy pool — only populated while a registered player is active in the current round. */
let userDecoyAddresses: string[] = [];
let userDecoyNibs: Uint8Array[] = [];

function parseAddrNibs(addr: string): Uint8Array {
  const nibs = addressNibbles(addr);
  const out = new Uint8Array(nibs.length);
  for (let i = 0; i < nibs.length; i++) out[i] = parseInt(nibs[i], 16);
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Store
// ─────────────────────────────────────────────────────────────────────────────

type Listener = (s: MockState) => void;

/**
 * Build a fresh state. `blank=false` (the default) is the "lively spawn" used
 * at module load and at round auto-restart: seed disclosures applied so the
 * first impression isn't a flat board. `blank=true` is what `reset()` uses —
 * every player starts with no disclosures, score 0, joined "right now".
 *
 * Either way, every player joins at the round start (joinedAtMs = now) and
 * the round timer is fresh. `roundNumber` is set explicitly by the caller
 * (`restartRound` bumps it, `reset` and module-load both pass 1).
 */
function initialState(blank = false, roundNumber = 1): MockState {
  const now = Date.now();
  const players: PlayerState[] = SEED_PLAYERS.map((s) => ({
    handle: s.handle,
    address: s.address,
    playerId: s.playerId,
    disclosures: [],
    joinedAtMs: now,
    storedScore: 0n,
    lastUpdateMs: now,
    status: "active",
  }));

  if (!blank) {
    // Apply the seed disclosures at the round start (ts = now). Because
    // `flushScore` no-ops when nowMs <= lastUpdateMs, this leaves storedScore
    // at 0 — the lively feel comes from the disclosed cells, not from a
    // pre-rolled score.
    for (const [handle, position] of STARTING_DISCLOSURES) {
      const p = players.find((x) => x.handle === handle)!;
      const value = parseInt(addressNibbles(p.address)[position], 16);
      applyDisclose(p, [[position, value]], now);
    }
  }

  return {
    game: {
      startMs: now,
      threshold: 0,
      nextThresholdAtMs: now + EPOCH_SECONDS * 1000,
      roundEndsAtMs: now + ROUND_DURATION_SECONDS * 1000,
      roundNumber,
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
  if (thresholdTimer !== undefined) {
    clearTimeout(thresholdTimer);
    thresholdTimer = undefined;
  }
  // Once the game has ended (winner declared), the threshold should freeze —
  // otherwise the still-active winner would get auto-eliminated under
  // reason=1 the moment the threshold caught up to their disclosed_count.
  if (state.game.ended) return;
  const delay = Math.max(0, state.game.nextThresholdAtMs - Date.now());
  thresholdTimer = setTimeout(() => mockStore.advanceThreshold(), delay);
}

// ── Auto round restart ────────────────────────────────────────────────────────
//
// Independent of the threshold timer, a second timer drives the fixed-cadence
// round restart. At `roundEndsAtMs` the current round is torn down and a new
// blank one starts. If a winner emerges before the timer fires, the "Game
// finished" state is held until this timer hits — so the cadence stays
// predictable at ROUND_DURATION_SECONDS regardless of how the round ends.

let roundTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleNextRoundRestart() {
  if (roundTimer !== undefined) {
    clearTimeout(roundTimer);
    roundTimer = undefined;
  }
  const delay = Math.max(0, state.game.roundEndsAtMs - Date.now());
  roundTimer = setTimeout(() => mockStore.restartRound(), delay);
}

/**
 * Promote `pendingRegistration` into an active player slot. Called from
 * `setPendingRegistration` (when their round is already current) and from
 * `restartRound` (when the new round number matches `forRound`). Hydrates
 * `userDecoyAddresses` / `userDecoyNibs` so `filterRoster` includes the
 * user-seeded decoys in this round's anonymity set.
 */
function activateRegisteredPlayer() {
  if (pendingRegistration === null) return;
  const reg = pendingRegistration;
  // Skip if already activated this round.
  if (state.players.some((p) => p.playerId === reg.derivedAddress)) return;
  const now = Date.now();
  userDecoyAddresses = reg.decoys;
  userDecoyNibs = reg.decoys.map(parseAddrNibs);
  const newPlayer: PlayerState = {
    handle: "You",
    address: reg.derivedAddress,
    playerId: reg.derivedAddress,
    disclosures: [],
    joinedAtMs: now,
    storedScore: 0n,
    lastUpdateMs: now,
    status: "active",
  };
  state = { ...state, players: [...state.players, newPlayer] };
  bump();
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
    // Clear any in-flight wallet registration — reset is a hard wipe.
    pendingRegistration = null;
    userDecoyAddresses = [];
    userDecoyNibs = [];
    bump();
    scheduleNextThresholdRise();
    scheduleNextRoundRestart();
  },

  /**
   * End the current round and immediately spawn a new one. Called by the
   * round timer when `roundEndsAtMs` is reached. Uses the non-blank spawn so
   * the new round feels alive from the first frame (seed disclosures applied,
   * same as a fresh page load). Bumps the round counter, and activates any
   * pending wallet registration whose `forRound` matches.
   */
  restartRound() {
    const nextRound = state.game.roundNumber + 1;
    state = initialState(false, nextRound);
    // Clear the previous round's user decoys; they only apply while a
    // registered player is active.
    userDecoyAddresses = [];
    userDecoyNibs = [];
    if (pendingRegistration !== null && pendingRegistration.forRound === nextRound) {
      activateRegisteredPlayer(); // bumps internally
    } else {
      bump();
    }
    scheduleNextThresholdRise();
    scheduleNextRoundRestart();
  },

  /**
   * Register a wallet user for an upcoming round. Stored module-scope until
   * the round begins. If `forRound` is already the current round (e.g. a
   * hook hydrated mid-round), activate immediately.
   */
  setPendingRegistration(reg: PendingRegistration) {
    pendingRegistration = reg;
    if (reg.forRound === state.game.roundNumber) {
      activateRegisteredPlayer(); // bumps internally
    } else {
      bump();
    }
  },

  /** Forget any pending wallet registration and remove the active player slot if present. */
  clearPendingRegistration() {
    const stalePlayerId = pendingRegistration?.derivedAddress;
    pendingRegistration = null;
    state = {
      ...state,
      players: stalePlayerId
        ? state.players.filter((p) => p.playerId !== stalePlayerId)
        : state.players,
    };
    userDecoyAddresses = [];
    userDecoyNibs = [];
    bump();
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
   *
   * No-op once the game has ended — the threshold freezes at its final value.
   */
  advanceThreshold() {
    if (state.game.ended) return;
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

  /**
   * Disclose one or more positions for the player identified by `playerId`.
   * Works for both the seeded mocks and the wallet-registered player (both
   * live in `state.players`). Values come from the address (truthful) so
   * the mock matches the contract's invariant.
   */
  disclose(playerId: string, positions: number[]) {
    const now = Date.now();
    const players = state.players.map((p) => {
      if (p.playerId !== playerId || p.status !== "active") return p;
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
    const justEnded = active.length === 1 && !game.ended;
    if (justEnded) {
      game = { ...game, ended: true, winnerPlayerId: active[0].playerId };
    }
    state = { ...state, players, game };
    bump();
    // Freeze the threshold once we have a winner — `scheduleNextThresholdRise`
    // sees `game.ended` and clears the pending timer without rearming.
    if (justEnded) scheduleNextThresholdRise();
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
 * split + `parseInt` on every poll. When a registered player is active, the
 * user-seeded `userDecoyNibs` pool is also scanned.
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
  for (let i = 0; i < userDecoyAddresses.length; i++) {
    const arr = userDecoyNibs[i];
    let ok = true;
    for (const [pos, val] of pairs) {
      if (arr[pos] !== val) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(userDecoyAddresses[i]);
  }
  return out;
}

// Kick off the threshold + round-restart timers on module load. `reset()`
// and `restartRound()` re-arm them; manual threshold advances reschedule via
// `scheduleNextThresholdRise` in `advanceThreshold`.
scheduleNextThresholdRise();
scheduleNextRoundRestart();

export { K as MOCK_K, EPOCH_SECONDS, ROUND_DURATION_SECONDS, THRESHOLD_GROWTH_PER_EPOCH };
