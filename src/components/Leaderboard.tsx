import { useMemo, useState } from "react";
import type { LeaderboardEntry, GameInfo } from "../lib/api";
import { abbrev, fmtNum } from "../lib/hex";
import { liveScore, ratePerMin } from "../lib/score";

type SortKey = "rank" | "player_id" | "points" | "rate";
type SortDir = "asc" | "desc";

interface Props {
  game: GameInfo | null;
  players: LeaderboardEntry[];
  nowSec: number;
  meId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function Leaderboard({ game, players, nowSec, meId, selectedId, onSelect }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("points");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const k = game ? BigInt(game.k) : 0n;

  const rows = useMemo(() => {
    const augmented = players.map((p) => {
      const stored = BigInt(p.stored_score);
      const lscore = liveScore(
        { stored, count: p.disclosed_count, k, lastUpdateTs: 0, isActive: p.status === "active" },
        // The backend already advanced stored to the join time; combined with
        // count*k*elapsed the live score grows steadily. We approximate
        // last_update_ts via joined_at since the polled `live_score` already
        // accounts for everything up to "now"; we use it directly below.
        nowSec,
      );
      // Prefer the freshly-polled backend live_score; client tick just keeps
      // the display moving between polls.
      const polled = BigInt(p.live_score);
      const display = polled > lscore ? polled : lscore;
      return { ...p, displayScore: display, perMin: ratePerMin(p.disclosed_count, k) };
    });

    const sorted = [...augmented].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "rank":
        case "points":
          cmp = a.displayScore < b.displayScore ? -1 : a.displayScore > b.displayScore ? 1 : 0;
          break;
        case "player_id":
          cmp = a.player_id.localeCompare(b.player_id);
          break;
        case "rate":
          cmp = a.perMin < b.perMin ? -1 : a.perMin > b.perMin ? 1 : 0;
          break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [players, sortKey, sortDir, k, nowSec]);

  const onHeader = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      // Sensible defaults per column.
      setSortDir(key === "player_id" ? "asc" : "desc");
    }
  };

  const arrow = (key: SortKey) => (sortKey === key ? (sortDir === "asc" ? "▲" : "▼") : "");

  return (
    <aside className="bg-panel border-l border-edge h-full flex flex-col min-h-0">
      <header className="px-4 py-3 border-b border-edge">
        <h2 className="text-ink text-sm uppercase tracking-widest">Leaderboard</h2>
        <p className="text-muted text-xs mt-1">
          {game ? `${game.active_player_count} active · k=${game.k}` : "…"}
        </p>
      </header>

      <table className="w-full text-sm">
        <thead className="text-muted text-xs uppercase border-b border-edge">
          <tr>
            <Th onClick={() => onHeader("rank")} sortable>
              # {arrow("rank")}
            </Th>
            <Th onClick={() => onHeader("player_id")} sortable>
              Player {arrow("player_id")}
            </Th>
            <Th onClick={() => onHeader("points")} sortable right>
              Points {arrow("points")}
            </Th>
            <Th onClick={() => onHeader("rate")} sortable right>
              /min {arrow("rate")}
            </Th>
          </tr>
        </thead>
      </table>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-sm">
          <tbody>
            {rows.map((p, i) => {
              const isMe = p.player_id === meId;
              const isSelected = p.player_id === selectedId;
              return (
                <tr
                  key={p.player_id}
                  className={[
                    "cursor-pointer transition-colors",
                    isSelected ? "bg-accent/10" : "hover:bg-edge/60",
                    p.status !== "active" ? "opacity-50" : "",
                  ].join(" ")}
                  onClick={() => onSelect(p.player_id)}
                >
                  <td className="px-3 py-2 text-muted w-8">{i + 1}</td>
                  <td className="px-3 py-2 font-mono text-ink">
                    <span className="block leading-none">{abbrev(p.player_id)}</span>
                    {isMe && <span className="text-accent text-[10px] uppercase tracking-widest">you</span>}
                  </td>
                  <td className="px-3 py-2 text-right text-ink tabular-nums">
                    {fmtNum(p.displayScore)}
                  </td>
                  <td className="px-3 py-2 text-right text-muted tabular-nums">
                    {fmtNum(p.perMin)}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-muted">no players yet</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </aside>
  );
}

function Th({
  children,
  onClick,
  right,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  sortable?: boolean;
  right?: boolean;
}) {
  return (
    <th
      onClick={onClick}
      className={[
        "px-3 py-2 select-none",
        right ? "text-right" : "text-left",
        onClick ? "cursor-pointer hover:text-ink" : "",
      ].join(" ")}
    >
      {children}
    </th>
  );
}
