// Mock api shim — same shape as src/lib/api.ts so components don't change.
// Synchronously computes the response from `mockStore`; wrapped in Promises so
// the polling hooks keep working unchanged.

import type {
  AnonymityDto,
  GameInfo,
  Leaderboard,
  LeaderboardEntry,
  PlayerDto,
  RosterDto,
} from "../lib/api";
import {
  EPOCH_SECONDS,
  MOCK_K,
  THRESHOLD_GROWTH_PER_EPOCH,
  bitmapNumber,
  currentRosterSize,
  disclosedCount,
  filterRoster,
  liveScore,
  mockStore,
} from "./store";

function gameInfo(): GameInfo {
  const s = mockStore.get();
  const active = s.players.filter((p) => p.status === "active").length;
  return {
    start_timestamp: Math.floor(s.game.startMs / 1000),
    epoch_duration_seconds: EPOCH_SECONDS,
    threshold_growth_per_epoch: THRESHOLD_GROWTH_PER_EPOCH,
    k: MOCK_K.toString(),
    active_player_count: active,
    game_ended: s.game.ended,
    winner: s.game.winnerPlayerId ?? "0x0",
    threshold: s.game.threshold,
    next_threshold_at: Math.floor(s.game.nextThresholdAtMs / 1000),
    roster_size: currentRosterSize(),
    round_ends_at: Math.floor(s.game.roundEndsAtMs / 1000),
    round_number: s.game.roundNumber,
  };
}

function leaderboardEntry(p: ReturnType<typeof mockStore.get>["players"][number], nowMs: number): LeaderboardEntry {
  const live = liveScore(p, nowMs);
  return {
    player_id: p.playerId,
    live_score: live.toString(),
    stored_score: p.storedScore.toString(),
    bitmap: bitmapNumber(p),
    disclosed_count: disclosedCount(p),
    status: p.status,
    joined_at: Math.floor(p.joinedAtMs / 1000),
    revealed_secret: p.revealedAddress ?? null,
    last_update_ts: Math.floor(p.lastUpdateMs / 1000),
  };
}

export const mockApi = {
  async game(): Promise<GameInfo> {
    return gameInfo();
  },

  async leaderboard(): Promise<Leaderboard> {
    const now = Date.now();
    const s = mockStore.get();
    return {
      game: gameInfo(),
      as_of_block: null,
      synced: true,
      players: s.players.map((p) => leaderboardEntry(p, now)),
    };
  },

  async player(id: string): Promise<PlayerDto> {
    const now = Date.now();
    const p = mockStore.get().players.find((x) => x.playerId === id);
    if (!p) {
      // Match the backend's "no such player" → an empty default rather than 404,
      // so the UI degrades gracefully.
      return {
        bitmap: 0,
        disclosed_count: 0,
        stored_score: "0",
        live_score: "0",
        last_update_ts: 0,
        status: "unregistered",
      };
    }
    return {
      bitmap: bitmapNumber(p),
      disclosed_count: disclosedCount(p),
      stored_score: p.storedScore.toString(),
      live_score: liveScore(p, now).toString(),
      last_update_ts: Math.floor(p.lastUpdateMs / 1000),
      status: p.status,
    };
  },

  async anonymity(id: string): Promise<AnonymityDto> {
    const p = mockStore.get().players.find((x) => x.playerId === id);
    const disclosures = p ? p.disclosures.slice() : [];
    // Roster is always "published" in mock mode — that's the casual-game frame.
    const candidates = filterRoster(disclosures);
    return {
      player_id: id,
      disclosures,
      extra: [],
      candidates,
      candidate_count: candidates.length,
    };
  },

  async anonymityPreview(player_id: string, extra: [number, number][]): Promise<AnonymityDto> {
    const p = mockStore.get().players.find((x) => x.playerId === player_id);
    const disclosures = p ? p.disclosures.slice() : [];
    const candidates = filterRoster([...disclosures, ...extra]);
    return {
      player_id,
      disclosures,
      extra,
      candidates,
      candidate_count: candidates.length,
    };
  },

  async roster(): Promise<RosterDto> {
    const players = mockStore.get().players;
    const addrs = players.map((p) => p.address);
    return { published: true, size: addrs.length, addresses: addrs };
  },

  // Mock has no chain — accept the V0 join shape and return a fake tx
  // hash so the FE flow proceeds. We pull the secret from the inner call
  // to keep parity with the real backend's extraction.
  async joinOnChain(req: {
    wallet: string;
    outside_execution: {
      calls: Array<{ calldata: string[] }>;
    };
    signature: string[];
  }): Promise<{ player_id: string; tx_hash: string }> {
    const secret = req.outside_execution.calls[0]?.calldata[0] ?? "0x0";
    return { player_id: secret, tx_hash: "0xmock" };
  },

  // Mock disclose isn't used (mock mode applies disclosures via mockStore in
  // PlayerInfo directly), but the method must exist to match the real surface.
  async disclose(req: { secret: string; positions: number[] }) {
    return { player_id: req.secret, tx_hash: "0xmock" };
  },

  // Mock identify isn't used (mock mode eliminates via mockStore in Hunt).
  async identify(_req: { claimed_secret: string; target_player_id: string }) {
    return { tx_hash: "0xmock" };
  },

  // Mock: a tx is instantly "confirmed" (no real chain to poll).
  async txStatus(_hash: string) {
    return {
      finality_status: "ACCEPTED_ON_L2",
      execution_status: "SUCCEEDED",
      failure_reason: null,
      confirmed: true,
      reverted: false,
    };
  },

  // Mock has no factory either — return a benign zero state.
  async factory() {
    return {
      address: "0x0",
      operator_count: 0,
      operators: [] as string[],
      round_count: 0,
      rounds: [] as Array<{
        round_number: number;
        game: string;
        points: string;
        started_at: number;
      }>,
      as_of_block: null,
      synced: false,
    };
  },
};
