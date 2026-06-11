// Backend client.
//
// Two modes:
// - **Mock** (default): everything runs in-browser against a fake game with
//   5 simulated players (see src/mock/). Lets you experiment with the UX
//   without a backend or any on-chain interaction.
// - **Real**: set `VITE_BACKEND_URL` (or omit it, to use the Vite dev-server
//   proxy at /v1/*) AND set `VITE_USE_REAL_BACKEND=1`.
//
// In real mode the same `api` object below makes HTTP calls; in mock mode the
// mocked `mockApi` is re-exported under the same name (no consumer changes).
const USE_REAL =
  (import.meta.env.VITE_USE_REAL_BACKEND as string | undefined) === "1";
const BASE = (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "";

// ── Shapes the backend returns (mirroring hexposed-backend/src/dto.rs) ────────

export interface GameInfo {
  start_timestamp: number;
  epoch_duration_seconds: number;
  threshold_growth_per_epoch: number;
  k: string;               // u128 as string
  active_player_count: number;
  game_ended: boolean;
  /**
   * V0 registration phase: `false` while the game is in REGISTRATION (the
   * operator hasn't started play yet). Optional because the mock doesn't set
   * it — treat a missing value as "play started" so the mock behaves as before.
   */
  play_started?: boolean;
  /**
   * Lifecycle phase derived by the backend: `"registration" | "play" | "ended"`.
   * Optional for the same reason as `play_started`.
   */
  phase?: "registration" | "play" | "ended";
  winner: string;
  /**
   * Current minimum required disclosure count. Optional because the real
   * backend's /v1/game payload doesn't expose it yet; the mock populates it
   * so the threshold-countdown UI can render.
   */
  threshold?: number;
  /** Wall-clock unix seconds at which `threshold` next rises. Same optionality as above. */
  next_threshold_at?: number;
  /**
   * Total starting anonymity-set size (players + decoys in the mock). Drives
   * the "You were one in X" copy in PlayerInfo. Optional — same reason as
   * the threshold fields above.
   */
  roster_size?: number;
  /**
   * Wall-clock unix seconds at which the current round ends and a new one
   * auto-starts. Same optionality story as the threshold fields. Drives the
   * "round ends in X" countdown in SiteHeader.
   */
  round_ends_at?: number;
  /** 1-based round counter; bumps every round restart. Same optionality story. */
  round_number?: number;
  /**
   * V0: address of this round's `HexposedPoints` (soulbound ERC20). Optional
   * because the legacy mock GameInfo doesn't include it; the V0 backend always
   * sets it from the contract's `game_info().points`.
   */
  points?: string;
}

export interface LeaderboardEntry {
  player_id: string;
  live_score: string;      // u128 as string
  stored_score: string;
  bitmap: number;
  disclosed_count: number;
  status: string;          // "active" | "eliminated" | "unregistered"
  joined_at: number;
  /**
   * V0: wallet bound to this player_id at join (the public points-recipient).
   * `null` if the indexer hasn't seen the corresponding `PlayerJoined` yet.
   */
  owner?: string | null;
  /**
   * V0: the disclosed secret, set once the player has been publicly
   * identified (was `revealed_address` in the pre-V0 shape).
   */
  revealed_secret?: string | null;
  /**
   * Last flush timestamp (unix seconds). Optional because the real backend's
   * /v1/leaderboard payload doesn't (yet) include it; the in-browser mock
   * populates it so the leaderboard's client-side tick stays in sync with
   * PlayerInfo. When missing, consumers should fall back to the polled
   * `live_score` directly and skip client-side extrapolation.
   */
  last_update_ts?: number;
}

export interface Leaderboard {
  game: GameInfo;
  as_of_block: number | null;
  synced: boolean;
  players: LeaderboardEntry[];
}

export interface PlayerDto {
  bitmap: number;
  disclosed_count: number;
  stored_score: string;
  live_score: string;
  last_update_ts: number;
  status: string;
  /** V0: wallet bound at join. `0x0` before join. */
  owner?: string;
}

export interface AnonymityDto {
  player_id: string;
  disclosures: [number, number][];
  extra: [number, number][];
  candidates: string[] | null;
  candidate_count: number | null;
}

export interface RosterDto {
  published: boolean;
  size: number;
  addresses: string[] | null;
}

// ── Fetchers ──────────────────────────────────────────────────────────────────

async function get<T>(path: string): Promise<T> {
  // `no-store`: these endpoints are polled for live state, and the backend
  // sets no Cache-Control — without this the browser serves repeat GETs from
  // its HTTP cache, so a disclose/score update only appears after a hard
  // reload. Force every poll to hit the network.
  const r = await fetch(`${BASE}${path}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}
async function postJson<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}

/**
 * V0 wallet-in-proof: request body for `POST /v1/join`. The user signs the
 * SNIP-9 OutsideExecution typed data via `wallet.signMessage`; the backend
 * wraps it in a relayer outer invoke and runs prove + submit.
 */
export interface JoinRequest {
  wallet: string;
  outside_execution: {
    caller: string;
    nonce: string;
    execute_after: number;
    execute_before: number;
    calls: Array<{ to: string; selector: string; calldata: string[] }>;
  };
  signature: string[];
  /** SNIP-9 version the wallet supports ("1" | "2"); the backend picks the
   * matching execute_from_outside* selector. Detected via SNIP-5; absent ⇒ V2. */
  version?: string;
}

/**
 * V0: response from `POST /v1/join` — the relayer-signed prove+submit cycle.
 */
export interface JoinResponse {
  player_id: string;
  tx_hash: string;
}

/**
 * Local-proving split — response from `POST /v1/join/prepare`. The backend
 * signs a virtual Tx A (with its relayer/prover key) and returns it for the
 * client to prove **on its own machine** (via the dinner companion). No key
 * material is in here: Tx A is zero-fee and never broadcast.
 */
export interface PreparedJoin {
  /** Signed invoke-v3 Tx A — feed to dinner's `/v1/prove` as `payload.transaction`. */
  transaction: unknown;
  /** Reference block to prove against (`payload.block_number`). */
  block_number: number;
  /** player_id derived from the secret (echo). */
  player_id: string;
  /** Expected `proof_facts[8]` = hash([player_id, wallet]); re-checked at submit. */
  expected_fact: string;
}

/** Body of `POST /v1/join/submit`: the join request plus the locally-made proof. */
export interface JoinSubmitRequest extends JoinRequest {
  proof: { proof: string; proof_facts: string[] };
}

/** V0: `POST /v1/disclose` — reveal nibbles at `positions`. Backend derives the
 * values from the secret, proves `prove_disclose`, and submits `disclose_digits`. */
export interface DiscloseRequest {
  secret: string;
  positions: number[];
  /** Round to disclose in; defaults to the active round when omitted. */
  round?: number;
}

/** `POST /v1/disclose` enqueues a job and returns its id (proving + relaying
 * happen in the background). Poll `discloseJob(id)` for the result. */
export interface DiscloseEnqueued {
  job_id: string;
  player_id: string;
}

/** Local-proving split for disclose — response from `POST /v1/disclose/prepare`.
 * The backend signs a virtual Tx A (`prove_disclose`) for the client to prove
 * on its own machine; same shape as `PreparedJoin`. */
export interface PreparedDisclose {
  transaction: unknown;
  block_number: number;
  player_id: string;
  expected_fact: string;
}

/** Body of `POST /v1/disclose/submit`: the disclose request plus the local proof. */
export interface DiscloseSubmitRequest extends DiscloseRequest {
  proof: { proof: string; proof_facts: string[] };
}

/** `POST /v1/disclose/submit` response — synchronous (prove already happened
 * on the client), returns the relayed Tx B hash directly. */
export interface DiscloseDone {
  player_id: string;
  tx_hash: string;
}

/** `GET /v1/disclose/jobs/:id` — status of an enqueued disclose. */
export interface DiscloseJob {
  job_id: string;
  /** "proving" | "submitting" | "done" | "failed". */
  status: string;
  player_id: string;
  /** Tx B hash, set when status === "done". */
  tx_hash?: string;
  /** Set when status === "failed". */
  error?: string;
}

/** V0: `GET /v1/tx/:hash` — distilled tx status for the join-confirmation poll. */
export interface TxStatus {
  finality_status: string | null;
  execution_status: string | null;
  failure_reason: string | null;
  /** At least preconfirmed (PRE_CONFIRMED / ACCEPTED_ON_L2 / L1) and not reverted. */
  confirmed: boolean;
  /** Reverted on-chain (e.g. 'Join window closed'). */
  reverted: boolean;
}

/** V0: `GET /v1/factory` — factory address + operator set + rounds, for the
 * operator console (`/operator`). Operator hexes are lowercase and stripped
 * of leading zeros. */
export interface FactoryInfo {
  address: string;
  operator_count: number;
  operators: string[];
  round_count: number;
  rounds: FactoryRound[];
  as_of_block: number | null;
  synced: boolean;
  /** V0: relayer wallet address (pays gas for the join Tx B). */
  relayer_address?: string;
  /** Account that signs the virtual Tx A. The FE uses THIS as the SNIP-9
   * OutsideExecution `caller` (exact-match caller check, accepted by every
   * SNIP-9 wallet). Absent when no prover/relayer is configured. */
  prover_account?: string;
}

export interface FactoryRound {
  round_number: number;
  game: string;
  points: string;
  started_at: number;
  /** V0: `true` once `close_round` or `claim_win` has run on the round's game.
   * Set by the backend's factory poller from a `game_info().game_ended` read.
   * Optional because older backends don't populate it. */
  game_ended?: boolean;
  /** V0 registration phase: `false` while the round is in REGISTRATION. The
   * operator console shows "Start game" only when this is false (and the round
   * isn't ended). Optional because older backends don't populate it. */
  play_started?: boolean;
  /** Registered players (REGISTRATION) / players still alive (PLAY). Optional —
   * older backends omit it. */
  active_player_count?: number;
  /** Total players who ever joined this round (alive + eliminated). Optional. */
  total_players?: number;
  /** `game_info().start_timestamp` (0 in REGISTRATION) + epoch params, so the
   * top bar can compute each open round's live threshold. Optional. */
  start_timestamp?: number;
  epoch_duration_seconds?: number;
  threshold_growth_per_epoch?: number;
  /** Off-chain auto-start time (unix seconds) if the operator scheduled one. */
  scheduled_start_at?: number;
}

// ── Game automation (repeating games) — mirrors hexposed-backend/src/automation.rs ──

/** Operator-editable template snapshotted into each automated game at creation. */
export interface AutomationTemplate {
  epoch_duration_secs: number;
  growth: number;
  k: string; // u128 as string
  play_duration_secs: number;
}

export interface AutomationGame {
  round: number;
  created_ts: number;
  start_ts: number;
  close_ts: number;
  epoch: number;
  growth: number;
  k: string;
  play: number;
  started: boolean;
  closed: boolean;
  closed_early: boolean;
  active_player_count: number | null;
}

/** Operator wallet-signature authorization (see lib/operatorAuth.ts). Sent in
 * the body of automation admin writes; the backend verifies it against the
 * on-chain operator set. */
export interface OperatorAuth {
  wallet: string;
  action: string;
  nonce: string;
  expires_at: number;
  signature: string[];
}

/** `GET /v1/automation` — config + live pipeline status for the operator console. */
export interface AutomationStatus {
  active: boolean;
  /** Inactive but still finishing in-flight games (drain). */
  draining: boolean;
  /** Non-null ⇒ hard-frozen after repeated failures; needs operator Resume. */
  paused:
    | { action: string; round: number | null; error: string; attempts: number; ts: number }
    | null;
  anchor_ts: number;
  template: AutomationTemplate;
  first_round: number;
  /** Round currently in PLAY (managed), if any. */
  current: number | null;
  /** Round currently open for joins (managed), if any. */
  open: number | null;
  next_actions: {
    next_create_ts: number | null;
    next_start: { round: number; ts: number } | null;
    next_close: { round: number; ts: number } | null;
  };
  games: AutomationGame[];
  upcoming: Array<{ start_ts: number; close_ts: number }>;
}

const realApi = {
  game: () => get<GameInfo>("/v1/game"),
  player: (id: string) => get<PlayerDto>(`/v1/player/${id}`),
  leaderboard: () => get<Leaderboard>("/v1/leaderboard"),
  anonymity: (id: string) => get<AnonymityDto>(`/v1/anonymity/${id}`),
  anonymityPreview: (player_id: string, extra: [number, number][]) =>
    postJson<AnonymityDto>("/v1/anonymity/preview", { player_id, extra }),
  roster: () => get<RosterDto>("/v1/roster"),
  // ── Round-scoped reads (one round per route) ──────────────────────────────
  gameRound: (round: number) => get<GameInfo>(`/v1/round/${round}`),
  playerRound: (round: number, id: string) =>
    get<PlayerDto>(`/v1/round/${round}/player/${id}`),
  leaderboardRound: (round: number) =>
    get<Leaderboard>(`/v1/round/${round}/leaderboard`),
  anonymityRound: (round: number, id: string) =>
    get<AnonymityDto>(`/v1/round/${round}/anonymity/${id}`),
  anonymityPreviewRound: (round: number, player_id: string, extra: [number, number][]) =>
    postJson<AnonymityDto>("/v1/anonymity/preview", { player_id, extra, round }),
  rosterRound: (round: number) => get<RosterDto>(`/v1/round/${round}/roster`),
  /**
   * V0 wallet-in-proof: posts the user-signed SNIP-9 OutsideExecution
   * wrapping `game.prove_join(secret)`. Backend wraps in a relayer outer
   * invoke, prove-and-submits Tx B, returns `{player_id, tx_hash}`. The
   * on-chain `player_owner` is the user's wallet (per the proof's commit).
   */
  joinOnChain: (req: JoinRequest) =>
    postJson<JoinResponse>("/v1/join", req),
  /** Which SNIP-9 OutsideExecution version a wallet supports ("1" | "2" | null),
   * detected server-side (the browser can't read the node directly — CORS).
   * `deployed` is false when the account isn't on-chain yet — in which case
   * `version` is null because an undeployed account has no entry points, which
   * is a distinct situation from "deployed but lacks SNIP-9". */
  snip9Version: (wallet: string) =>
    get<{ version: string | null; deployed: boolean }>(`/v1/snip9-version/${wallet}`),
  /** Local-proving split, step 1: ask the backend to sign a virtual Tx A for the
   * client to prove locally (via dinner). Returns the signed tx + reference block. */
  joinPrepare: (req: JoinRequest) =>
    postJson<PreparedJoin>("/v1/join/prepare", req),
  /** Local-proving split, step 2: hand the locally-generated proof back; the
   * backend verifies it commits to (player_id, wallet) and relays Tx B. */
  joinSubmit: (req: JoinSubmitRequest) =>
    postJson<JoinResponse>("/v1/join/submit", req),
  /** V0: enqueue a disclose (backend proves + relays in the background).
   * Returns `{job_id}` — poll `discloseJob` for the result. */
  disclose: (req: DiscloseRequest) =>
    postJson<DiscloseEnqueued>("/v1/disclose", req),
  /** Poll an enqueued disclose job's status. */
  discloseJob: (id: string) =>
    get<DiscloseJob>(`/v1/disclose/jobs/${id}`),
  /** Local-proving split, step 1: get a signed virtual Tx A (`prove_disclose`)
   * to prove locally (via dinner). */
  disclosePrepare: (req: DiscloseRequest) =>
    postJson<PreparedDisclose>("/v1/disclose/prepare", req),
  /** Local-proving split, step 2: hand the locally-generated proof back; the
   * backend verifies it and relays Tx B, returning the tx hash directly. */
  discloseSubmit: (req: DiscloseSubmitRequest) =>
    postJson<DiscloseDone>("/v1/disclose/submit", req),
  /** V0: snipe — `identify_player(claimed_secret, target)` (relayer-submitted,
   * no proof). `round` defaults to the active round. Returns `{tx_hash}`. */
  identify: (req: { claimed_secret: string; target_player_id: string; round?: number }) =>
    postJson<{ tx_hash: string }>("/v1/identify", req),
  /** Nudge the backend indexer to poll immediately — call right after a write tx
   * returns a hash so its on-chain effect surfaces in a couple seconds instead of
   * at the next indexer interval. Best-effort, fire-and-forget. */
  poke: (): Promise<void> =>
    fetch(`${BASE}/v1/poke`, { method: "POST" }).then(() => {}).catch(() => {}),
  /** V0: poll a tx's finality/execution status (join/disclose confirmation). */
  txStatus: (hash: string) => get<TxStatus>(`/v1/tx/${hash}`),
  /** V0: factory address + operator set + round list, for `/operator`. */
  factory: () => get<FactoryInfo>("/v1/factory"),
  /** Off-chain auto-start schedule: round → unix start ts. */
  schedule: () => get<Record<string, number>>("/v1/schedule"),
  /** Operator-gated: set (or clear, with `start_at: null`) a round's auto-start
   * time. `token` is the backend `OPERATOR_TOKEN` (Bearer). */
  scheduleStart: (round: number, start_at: number | null, token: string) =>
    fetch(`${BASE}/v1/admin/schedule-start`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ round, start_at }),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`schedule-start: HTTP ${r.status} ${await r.text()}`);
      return r.json() as Promise<{ round: number; start_at: number | null; cleared: boolean }>;
    }),
  /** Game automation: current config + live pipeline status (open read). */
  automation: () => get<AutomationStatus>("/v1/automation"),
  /** Operator-gated: set the automation config (activate / deactivate / edit
   * template). Authorized by an operator wallet signature (`auth`). */
  setAutomation: (
    cfg: { active: boolean; anchor_ts: number; template: AutomationTemplate },
    auth: OperatorAuth,
  ) =>
    fetch(`${BASE}/v1/admin/automation`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...cfg, auth }),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`automation: HTTP ${r.status} ${await r.text()}`);
      return r.json() as Promise<AutomationStatus>;
    }),
  /** Operator-gated: clear a failure-pause and resume the controller. */
  resumeAutomation: (auth: OperatorAuth) =>
    fetch(`${BASE}/v1/admin/automation/resume`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ auth }),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`automation/resume: HTTP ${r.status} ${await r.text()}`);
      return r.json() as Promise<AutomationStatus>;
    }),
};

// Toggle: real backend (when VITE_USE_REAL_BACKEND=1) vs in-browser mock.
// The mock implements the same surface — see src/mock/api.ts.
import { mockApi } from "../mock/api";
export const api: typeof realApi = USE_REAL ? realApi : mockApi;

// ── Identity (the local user) ─────────────────────────────────────────────────
//
// The browser remembers who "me" is locally. For MVP this is just a player_id +
// address pair the user sets; real wallet/burner-key integration is a separate
// piece. Pre-filled to the live mainnet player so the demo works out of the box.

export interface Me {
  player_id: string;
  address: string;
}

const ME_KEY = "hexposed.me";
// V0: `address` is conceptually the player's 252-bit secret — the value
// hunters disclose nibbles of (was a Starknet address in the pre-V0 contract).
// Pre-filled to the only player on the live mainnet V0 round 1, who has
// already self-eliminated; the demo lands on the post-elimination state.
export const defaultMe: Me = {
  player_id: "0x02b3c1695fcb32dbb77e3af0269291e795a94da5db208dd6955c6955361d2c75",
  address: "0x012345678901234567890123456789012345678901234567890123456789012",
};

export function loadMe(): Me {
  try {
    const raw = localStorage.getItem(ME_KEY);
    if (!raw) return defaultMe;
    const m = JSON.parse(raw) as Me;
    if (!m.player_id || !m.address) return defaultMe;
    return m;
  } catch {
    return defaultMe;
  }
}
export function saveMe(m: Me) {
  localStorage.setItem(ME_KEY, JSON.stringify(m));
}
