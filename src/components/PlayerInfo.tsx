import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { AnonymityDto, GameInfo, PlayerDto } from "../lib/api";
import { addressNibbles, fmtNum } from "../lib/hex";
import { liveScore, ratePerMin } from "../lib/score";
import { mockStore } from "../mock/store";

interface Props {
  game: GameInfo | null;
  me: { player_id: string; address: string };
  meState: PlayerDto | null;
  myAnonymity: AnonymityDto | null;
  nowSec: number;
  /** Non-null in mock mode — the impersonated player's handle, used to drive the mock disclose action. */
  myHandle: string | null;
  onEditMe: () => void;
}

export function PlayerInfo({ game, me, meState, myAnonymity, nowSec, myHandle, onEditMe }: Props) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<AnonymityDto | null>(null);
  const [previewing, setPreviewing] = useState(false);

  // Switching impersonation in mock mode (or changing identity in real mode)
  // should drop any in-progress digit selection — otherwise positions from the
  // previous player's grid would carry over.
  useEffect(() => {
    setSelected(new Set());
    setPreview(null);
  }, [me.address]);

  const nibbles = useMemo(() => addressNibbles(me.address), [me.address]);
  const disclosed = useMemo(() => {
    const s = new Set<number>();
    for (const [p] of myAnonymity?.disclosures ?? []) s.add(p);
    return s;
  }, [myAnonymity]);
  const disclosedValues = useMemo(() => {
    const m = new Map<number, number>();
    for (const [p, v] of myAnonymity?.disclosures ?? []) m.set(p, v);
    return m;
  }, [myAnonymity]);

  const k = game ? BigInt(game.k) : 0n;
  const count = meState?.disclosed_count ?? 0;

  const score = meState
    ? liveScore(
        {
          stored: BigInt(meState.stored_score),
          count,
          k,
          lastUpdateTs: meState.last_update_ts,
          isActive: meState.status === "active",
        },
        nowSec,
      )
    : 0n;
  const perMin = ratePerMin(count, k);

  // Selecting a new digit triggers a /preview call so we can show the would-be
  // anonymity set + new rate.
  const newCount = count + selected.size;
  const newPerMin = ratePerMin(newCount, k);

  const togglePosition = async (pos: number) => {
    if (disclosed.has(pos)) return; // already disclosed on-chain
    const next = new Set(selected);
    if (next.has(pos)) next.delete(pos);
    else next.add(pos);
    setSelected(next);

    const extra: [number, number][] = [...next].map((p) => [p, parseInt(nibbles[p], 16)]);
    if (extra.length === 0) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    try {
      const p = await api.anonymityPreview(me.player_id, extra);
      setPreview(p);
    } catch (e) {
      console.error("preview failed", e);
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const onDisclose = () => {
    const positions = [...selected];
    if (myHandle) {
      // Mock mode: actually mutate the store. (In real mode this would call
      // /v1/prove + /v1/submit and needs in-browser SNIP-36 signing.)
      mockStore.disclose(myHandle, positions);
      setSelected(new Set());
      setPreview(null);
    } else {
      alert(
        `TODO (real mode): disclose ${positions.length} digit(s)\n` +
          positions.map((p) => `  pos=${p}  value=${nibbles[p]}`).join("\n"),
      );
    }
  };

  const currentSet = myAnonymity?.candidate_count;
  const previewSet = preview?.candidate_count;

  return (
    <section className="bg-panel h-full flex flex-col p-6 min-h-0 overflow-auto">
      <header className="flex items-baseline justify-between mb-4">
        <div>
          <h2 className="text-ink text-sm uppercase tracking-widest">You</h2>
          <p className="text-muted text-xs mt-1 font-mono">
            player_id {me.player_id.slice(0, 10)}…{me.player_id.slice(-4)}
          </p>
        </div>
        <button
          onClick={onEditMe}
          className="text-xs text-muted hover:text-ink underline underline-offset-2"
        >
          change identity
        </button>
      </header>

      <AddressGrid
        nibbles={nibbles}
        disclosed={disclosed}
        disclosedValues={disclosedValues}
        selected={selected}
        onClick={togglePosition}
      />

      <div className="mt-6 flex items-end gap-8">
        <div>
          <div className="text-muted text-xs uppercase tracking-widest">Points</div>
          <div className="text-4xl font-mono text-ink tabular-nums leading-tight">
            {fmtNum(score)}
          </div>
          <div className="text-muted text-xs font-mono mt-1">
            +{fmtNum(perMin)} / min · {count} disclosed
          </div>
        </div>

        {selected.size > 0 && (
          <div className="border-l border-edge pl-8">
            <div className="text-muted text-xs uppercase tracking-widest">If disclosed</div>
            <div className="text-2xl font-mono text-success tabular-nums leading-tight">
              +{fmtNum(newPerMin)} / min
            </div>
            <div className="text-muted text-xs font-mono mt-1">
              {newCount} disclosed · +{fmtNum(newPerMin - perMin)}
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 text-ink italic">
        You are one in{" "}
        <span className="text-accent not-italic tabular-nums">{currentSet ?? "—"}</span>
        {selected.size > 0 && (
          <>
            {". "}You'd be one in{" "}
            <span className="text-success not-italic tabular-nums">
              {previewing ? "…" : previewSet ?? "—"}
            </span>
          </>
        )}
        .
      </div>

      {selected.size > 0 && (
        <div className="mt-6">
          <button
            onClick={onDisclose}
            className="px-5 py-2 bg-accent/20 hover:bg-accent/30 border border-accent text-accent rounded font-medium uppercase tracking-widest text-sm"
          >
            Disclose {selected.size} digit{selected.size > 1 ? "s" : ""}
          </button>
          <button
            onClick={() => {
              setSelected(new Set());
              setPreview(null);
            }}
            className="ml-3 text-xs text-muted hover:text-ink underline underline-offset-2"
          >
            cancel selection
          </button>
        </div>
      )}
    </section>
  );
}

function AddressGrid({
  nibbles,
  disclosed,
  disclosedValues,
  selected,
  onClick,
}: {
  nibbles: string[];
  disclosed: Set<number>;
  disclosedValues: Map<number, number>;
  selected: Set<number>;
  onClick: (pos: number) => void;
}) {
  // 63 nibbles across — split into rows of 21 for readability.
  const rowSize = 21;
  const rows: number[][] = [];
  for (let i = 0; i < nibbles.length; i += rowSize) {
    rows.push(Array.from({ length: rowSize }, (_, j) => i + j).filter((p) => p < nibbles.length));
  }

  return (
    <div className="font-mono text-2xl">
      {rows.map((row, ri) => (
        <div key={ri} className="flex gap-0.5 mb-1">
          {row.map((pos) => {
            const ch = nibbles[pos];
            const isDisc = disclosed.has(pos);
            const isSel = selected.has(pos);
            const cls = [
              "relative w-8 h-10 flex items-center justify-center rounded select-none transition-colors",
              "border",
              isDisc
                ? "bg-danger/25 border-danger/50 text-ink"
                : isSel
                  ? "bg-success/25 border-success/60 text-ink cursor-pointer"
                  : "bg-edge/40 border-edge hover:border-muted text-ink cursor-pointer",
            ].join(" ");
            return (
              <button
                key={pos}
                type="button"
                onClick={() => onClick(pos)}
                className={cls}
                title={`position ${pos}${isDisc ? ` · disclosed (=${disclosedValues.get(pos)?.toString(16)})` : ""}`}
                disabled={isDisc}
              >
                <span>{ch}</span>
                <span className="absolute -bottom-3 text-[8px] text-muted font-sans">{pos}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
