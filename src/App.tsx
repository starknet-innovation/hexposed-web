import { useEffect, useState } from "react";
import { Hunt } from "./components/Hunt";
import { Leaderboard } from "./components/Leaderboard";
import { PlayerInfo } from "./components/PlayerInfo";
import { SetMe } from "./components/SetMe";
import { api, loadMe, saveMe } from "./lib/api";
import type { AnonymityDto, Leaderboard as LB, Me, PlayerDto } from "./lib/api";
import { usePolling, useNowTick } from "./hooks/usePolling";

function App() {
  const [me, setMe] = useState<Me>(() => loadMe());
  const [editing, setEditing] = useState(false);
  const [huntTargetId, setHuntTargetId] = useState<string | null>(null);

  const nowSec = useNowTick(250);

  const { data: lb, err: lbErr } = usePolling<LB>(() => api.leaderboard(), 3000);
  const { data: meState } = usePolling<PlayerDto>(() => api.player(me.player_id), 5000, [me.player_id]);
  const { data: myAnon } = usePolling<AnonymityDto>(
    () => api.anonymity(me.player_id),
    5000,
    [me.player_id],
  );
  const { data: targetAnon } = usePolling<AnonymityDto>(
    () =>
      huntTargetId
        ? api.anonymity(huntTargetId)
        : Promise.resolve(null as unknown as AnonymityDto),
    5000,
    [huntTargetId],
  );

  // You can't hunt yourself — drop the target if it's me.
  useEffect(() => {
    if (huntTargetId === me.player_id) setHuntTargetId(null);
  }, [huntTargetId, me.player_id]);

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

  return (
    <div className="h-screen w-screen grid grid-cols-[1fr_25%] grid-rows-[1fr_1fr] bg-bg text-ink overflow-hidden">
      <div className="row-span-1 col-start-1 min-h-0 border-b border-edge">
        <PlayerInfo
          game={game}
          me={me}
          meState={meState}
          myAnonymity={myAnon}
          nowSec={nowSec}
          onEditMe={() => setEditing(true)}
        />
      </div>

      <div className="row-start-2 col-start-1 min-h-0">
        <Hunt targetId={huntTargetId} anonymity={huntTargetId ? targetAnon : null} />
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

      {editing && (
        <SetMe initial={me} onSave={onSaveMe} onCancel={() => setEditing(false)} />
      )}

      {lbErr && <ErrorBar message={lbErr} />}
    </div>
  );
}

function ErrorBar({ message }: { message: string }) {
  return (
    <div className="fixed bottom-2 left-2 right-[26%] bg-danger/20 border border-danger/50 text-danger text-xs px-3 py-2 rounded font-mono">
      backend: {message}
    </div>
  );
}

export default App;
