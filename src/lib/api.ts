// Backend client. The base URL is configurable via VITE_BACKEND_URL; we default
// to "" so requests hit the Vite dev-server proxy (see vite.config.ts), which
// forwards `/v1/*` to the local backend in dev. In prod, set VITE_BACKEND_URL.
const BASE = (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "";

// ── Shapes the backend returns (mirroring hexposed-backend/src/dto.rs) ────────

export interface GameInfo {
  start_timestamp: number;
  epoch_duration_seconds: number;
  threshold_growth_per_epoch: number;
  k: string;               // u128 as string
  active_player_count: number;
  game_ended: boolean;
  winner: string;
}

export interface LeaderboardEntry {
  player_id: string;
  live_score: string;      // u128 as string
  stored_score: string;
  bitmap: number;
  disclosed_count: number;
  status: string;          // "active" | "eliminated" | "unregistered"
  joined_at: number;
  revealed_address: string | null;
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
  const r = await fetch(`${BASE}${path}`);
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

export const api = {
  game: () => get<GameInfo>("/v1/game"),
  player: (id: string) => get<PlayerDto>(`/v1/player/${id}`),
  leaderboard: () => get<Leaderboard>("/v1/leaderboard"),
  anonymity: (id: string) => get<AnonymityDto>(`/v1/anonymity/${id}`),
  anonymityPreview: (player_id: string, extra: [number, number][]) =>
    postJson<AnonymityDto>("/v1/anonymity/preview", { player_id, extra }),
  roster: () => get<RosterDto>("/v1/roster"),
};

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
export const defaultMe: Me = {
  player_id: "0x33a24dcf961aede91d2b997da2d2d0958ee9c5c3ae1789d93ee4b31949c185a",
  address: "0x079fef4e552568e93fdc88e31d349e4219d7568aafd9495df76dec2c70d6044a",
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
