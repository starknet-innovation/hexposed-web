import { useEffect, useMemo, useState } from "react";
import { AdminBar } from "./components/AdminBar";
import { Hunt } from "./components/Hunt";
import type { TargetStats } from "./components/Hunt";
import { Leaderboard } from "./components/Leaderboard";
import { PlayerInfo } from "./components/PlayerInfo";
import { SetMe } from "./components/SetMe";
import { api, loadMe, saveMe } from "./lib/api";
import type { AnonymityDto, Leaderboard as LB, Me, PlayerDto } from "./lib/api";
import { useNowTick, usePolling } from "./hooks/usePolling";
import { useMockVersion } from "./hooks/useMockStore";
import { ratePerMin } from "./lib/score";
import { mockStore } from "./mock/store";

// Mock mode is the default; toggle off by setting VITE_USE_REAL_BACKEND=1.
const USE_REAL = (import.meta.env.VITE_USE_REAL_BACKEND as string | undefined) === "1";

function App() {
  const storeVersion = useMockVersion();

  // In mock mode `me` is driven by the AdminBar's impersonation dropdown; in
  // real mode it's whatever the user set in localStorage (with a setup modal).
  const [me, setMe] = useState<Me>(() => (USE_REAL ? loadMe() : derivedMe()));
  useEffect(() => {
    if (USE_REAL) return;
    setMe(derivedMe());
  }, [storeVersion]);

  const [editing, setEditing] = useState(false);
  const [huntTargetId, setHuntTargetId] = useState<string | null>(null);

  const nowSec = useNowTick(250);
  // Mock store mutates instantly — re-poll on storeVersion so the UI doesn't
  // wait for the next interval. Tighter interval in mock for a snappier feel.
  const pollMs = USE_REAL ? 3000 : 500;

  const { data: lb, err: lbErr } = usePolling<LB>(() => api.leaderboard(), pollMs, [storeVersion]);
  const { data: meState } = usePolling<PlayerDto>(
    () => api.player(me.player_id),
    pollMs,
    [me.player_id, storeVersion],
  );
  const { data: myAnon } = usePolling<AnonymityDto>(
    () => api.anonymity(me.player_id),
    pollMs,
    [me.player_id, storeVersion],
  );
  const { data: targetAnon } = usePolling<AnonymityDto>(
    () =>
      huntTargetId
        ? api.anonymity(huntTargetId)
        : Promise.resolve(null as unknown as AnonymityDto),
    pollMs,
    [huntTargetId, storeVersion],
  );

  // Hunting yourself is meaningless — drop the target if it matches `me`.
  useEffect(() => {
    if (huntTargetId === me.player_id) setHuntTargetId(null);
  }, [huntTargetId, me.player_id]);

  // When impersonation changes (mock mode), clear any in-progress hunt so we
  // don't accidentally hunt "ourselves" mid-action.
  useEffect(() => {
    if (USE_REAL) return;
    setHuntTargetId(null);
  }, [me.player_id]);

  const onSelectPlayer = (id: string) => {
    if (id === me.player_id) return;
    setHuntTargetId(id);
  };

  const onSaveMe = (m: Me) => {
    saveMe(m);
    setMe(m);
    setEditing(false);
    setHuntTargetId(null);
  };

  const players = lb?.players ?? [];
  const game = lb?.game ?? null;

  // Stats for the player being hunted — disclosed-digit count, points/min, and
  // canonical (points-descending) leaderboard rank. Rank uses the polled
  // `live_score` directly so it stays stable between client ticks.
  const targetStats = useMemo<TargetStats | null>(() => {
    if (!huntTargetId || !game) return null;
    const entry = players.find((p) => p.player_id === huntTargetId);
    if (!entry) return null;
    const sorted = [...players].sort((a, b) => {
      const av = BigInt(a.live_score);
      const bv = BigInt(b.live_score);
      return av < bv ? 1 : av > bv ? -1 : 0;
    });
    const rank = sorted.findIndex((p) => p.player_id === huntTargetId) + 1;
    const k = BigInt(game.k);
    return {
      disclosedCount: entry.disclosed_count,
      rank,
      perMin: ratePerMin(entry.disclosed_count, k),
    };
  }, [huntTargetId, players, game]);

  // The mock-store "me handle" — passed down so action handlers know which
  // mock player to mutate when the user clicks Disclose.
  const myHandle = useMemo(
    () => (USE_REAL ? null : mockStore.get().impersonating),
    [storeVersion],
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-bg text-ink overflow-hidden">
      {!USE_REAL && <AdminBar storeVersion={storeVersion} />}

      <div className="flex-1 grid grid-cols-[1fr_25%] grid-rows-[2fr_1fr] min-h-0">
        <div className="row-span-1 col-start-1 min-h-0 border-b border-edge">
          <PlayerInfo
            game={game}
            me={me}
            meState={meState}
            myAnonymity={myAnon}
            nowSec={nowSec}
            myHandle={myHandle}
            onEditMe={() => setEditing(true)}
          />
        </div>

        <div className="row-start-2 col-start-1 min-h-0">
          <Hunt
            targetId={huntTargetId}
            anonymity={huntTargetId ? targetAnon : null}
            meAddress={me.address}
            targetStats={targetStats}
          />
        </div>

        <div className="row-span-2 col-start-2 min-h-0">
          <Leaderboard
            game={game}
            players={players}
            nowSec={nowSec}
            meId={me.player_id}
            selectedId={huntTargetId}
            onSelect={onSelectPlayer}
          />
        </div>
      </div>

      {editing && (
        <SetMe initial={me} onSave={onSaveMe} onCancel={() => setEditing(false)} />
      )}

      {lbErr && <ErrorBar message={lbErr} />}
    </div>
  );
}

/** In mock mode, derive `me` from the currently-impersonated mock player. */
function derivedMe(): Me {
  const s = mockStore.get();
  const cur = s.players.find((p) => p.handle === s.impersonating);
  return cur
    ? { player_id: cur.playerId, address: cur.address }
    : { player_id: "0x0", address: "0x0" };
}

function ErrorBar({ message }: { message: string }) {
  return (
    <div className="fixed bottom-2 left-2 right-[26%] bg-danger/20 border border-danger/50 text-danger text-xs px-3 py-2 rounded font-mono">
      backend: {message}
    </div>
  );
}

export default App;
