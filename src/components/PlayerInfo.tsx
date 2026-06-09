import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { AnonymityDto, GameInfo, LeaderboardEntry, PlayerDto } from "../lib/api";
import { proveLocally } from "../lib/dinner";
import { addressNibbles, fmtNum } from "../lib/hex";
import { liveScore, ratePerMin } from "../lib/score";
import { mockStore } from "../mock/store";

interface Props {
  game: GameInfo | null;
  /** Full leaderboard — used to compute "me"'s rank at game-over. */
  players: LeaderboardEntry[];
  me: { player_id: string; address: string };
  meState: PlayerDto | null;
  myAnonymity: AnonymityDto | null;
  nowSec: number;
  /**
   * Non-null in mock mode — the player_id to drive the mock disclose action.
   * For impersonation this is the mock player's player_id; for the registered
   * wallet user it's their derived address. In real-backend mode this is null
   * (Disclose falls back to a TODO toast).
   */
  myPlayerId: string | null;
  /**
   * Real-mode disclose key: the player's `secret` when they're an active
   * registered player in this browser. Null in read-only mode (we hold no
   * secret) and in mock mode (which discloses via the mock store). When set,
   * the Disclose button performs the real on-chain disclose via `/v1/disclose`.
   */
  discloseSecret?: string | null;
  /** Round being played; threaded into disclose + anonymity-preview so they hit
   * the right round's game. */
  round?: number;
  /** When set, prove the disclose on the user's own machine via the dinner
   * companion at this base URL (prepare → local prove → submit) instead of the
   * backend's async prove job. Mirrors registration's local-proving path. */
  localProving?: { baseUrl: string; network: string } | null;
  onEditMe: () => void;
  /**
   * V0: connected wallet is joined on-chain but the disclose key (`secret`)
   * isn't in this browser. Renders a banner; disclose still wires up but
   * has no secret to submit so it'd no-op. Defaults to false.
   */
  readOnly?: boolean;
}

/**
 * Pending-disclose state, mirroring Hunt's `Identifying` pacing: the user
 * clicks Disclose, we wait ~10–12 s (visible countdown), then actually apply
 * the disclosure. Keeps the "feels real" feel — disclosures aren't free.
 */
type DiscloseState =
  | { kind: "idle" }
  // Mock pacing: a fixed-duration fake wait.
  | { kind: "pending"; positions: number[]; deadline: number }
  // Real flow: prove (backend) → confirm (poll the tx).
  | { kind: "working"; positions: number[]; phase: "proving" | "confirming"; txHash?: string }
  | { kind: "error"; message: string };

/** Poll a disclose tx until it (pre)confirms or reverts (mirrors join). */
async function pollDiscloseTx(
  hash: string,
): Promise<{ reverted: boolean; reason: string | null }> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const s = await api.txStatus(hash);
      if (s.reverted) return { reverted: true, reason: s.failure_reason };
      if (s.confirmed) return { reverted: false, reason: null };
    } catch {
      // transient — keep polling
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { reverted: false, reason: null };
}

/** Distil a contract revert reason to its felt-encoded assert string. */
function shortReason(reason: string | null): string {
  if (!reason) return "unknown reason";
  const m = reason.match(/'([^']+)'/);
  return m ? m[1] : reason.split("\n")[0].slice(0, 120);
}

export function PlayerInfo({
  game,
  players,
  me,
  meState,
  myAnonymity,
  nowSec,
  myPlayerId,
  discloseSecret = null,
  round,
  localProving,
  onEditMe,
  readOnly = false,
}: Props) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<AnonymityDto | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [discloseState, setDiscloseState] = useState<DiscloseState>({ kind: "idle" });

  // Switching impersonation in mock mode (or changing identity in real mode)
  // should drop any in-progress digit selection — otherwise positions from the
  // previous player's grid would carry over. Also cancels any pending disclose
  // so we don't end up writing to a now-stale handle.
  useEffect(() => {
    setSelected(new Set());
    setPreview(null);
    setDiscloseState({ kind: "idle" });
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
  const eliminated = meState?.status === "eliminated";
  const gameEnded = game?.game_ended === true;

  // Final standings, computed only when the game has ended. Sort by polled
  // live_score descending — ties broken with "still active" ahead of
  // "eliminated" so the survivor reliably lands at #1 even if an eliminated
  // player happens to have an equal frozen score.
  const finalRank = useMemo(() => {
    if (!gameEnded || players.length === 0) return null;
    const ranked = [...players].sort((a, b) => {
      const av = BigInt(a.live_score);
      const bv = BigInt(b.live_score);
      if (av !== bv) return av < bv ? 1 : -1;
      if (a.status !== b.status) return a.status === "active" ? -1 : 1;
      return 0;
    });
    const idx = ranked.findIndex((p) => p.player_id === me.player_id);
    if (idx < 0) return null;
    return { rank: idx + 1, total: ranked.length };
  }, [gameEnded, players, me.player_id]);

  const score = meState
    ? liveScore(
        {
          stored: BigInt(meState.stored_score),
          count,
          k,
          lastUpdateTs: meState.last_update_ts,
          // Freeze once the game has ended — no more accrual past the end.
          isActive: meState.status === "active" && !gameEnded,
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
      const p =
        round !== undefined && !Number.isNaN(round)
          ? await api.anonymityPreviewRound(round, me.player_id, extra)
          : await api.anonymityPreview(me.player_id, extra);
      setPreview(p);
    } catch (e) {
      console.error("preview failed", e);
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const onDisclose = () => {
    if (discloseState.kind === "pending" || discloseState.kind === "working") return;
    const positions = [...selected];
    if (positions.length === 0) return;

    // Real mode: backend proves prove_disclose + submits disclose_digits; we
    // poll the tx to confirmation, then let the polling refresh the grid.
    if (discloseSecret) {
      setDiscloseState({ kind: "working", positions, phase: "proving" });
      void (async () => {
        try {
          let txHash: string | null = null;
          if (localProving) {
            // Local-prove: backend signs a virtual Tx A (prove_disclose), we
            // prove it on the user's own machine via dinner, then submit the
            // proof for the backend to relay Tx B (returns the hash directly).
            const prep = await api.disclosePrepare({ secret: discloseSecret, positions, round });
            const proof = await proveLocally({
              baseUrl: localProving.baseUrl,
              network: localProving.network,
              transaction: prep.transaction,
              blockNumber: prep.block_number,
              label: `hexposed:disclose round ${round ?? ""}`.trim(),
            });
            const done = await api.discloseSubmit({
              secret: discloseSecret,
              positions,
              round,
              proof,
            });
            txHash = done.tx_hash;
          } else {
            // Backend-prove: enqueue a job; the backend proves + relays in the
            // background and we poll it rather than holding one long request open.
            const enq = await api.disclose({ secret: discloseSecret, positions, round });
            const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
            const deadline = Date.now() + 180_000;
            while (Date.now() < deadline) {
              await sleep(2000);
              let job;
              try {
                job = await api.discloseJob(enq.job_id);
              } catch (err) {
                // A 404 means the backend no longer knows this job — almost always
                // because it restarted (jobs are in-memory). The disclosure may not
                // have landed; surface a friendly retry hint instead of a raw 404,
                // and let the grid polling reflect reality.
                if (err instanceof Error && /\b404\b/.test(err.message)) {
                  setDiscloseState({
                    kind: "error",
                    message:
                      "Couldn't confirm the disclose (the server restarted). If your digits don't update shortly, try again.",
                  });
                  return;
                }
                throw err;
              }
              if (job.status === "done" && job.tx_hash) {
                txHash = job.tx_hash;
                break;
              }
              if (job.status === "failed") throw new Error(job.error ?? "disclose failed");
              // else "proving" / "submitting" → keep waiting (phase stays "proving").
            }
          }
          if (!txHash) throw new Error("disclose timed out");
          void api.poke(); // nudge the indexer so the reddened digits show fast
          setDiscloseState({ kind: "working", positions, phase: "confirming", txHash });
          const outcome = await pollDiscloseTx(txHash);
          if (outcome.reverted) {
            setDiscloseState({
              kind: "error",
              message: `Disclose reverted on-chain: ${shortReason(outcome.reason)}.`,
            });
            return;
          }
          // Confirmed (or timed out — the disclosure will surface via polling).
          setSelected(new Set());
          setPreview(null);
          setDiscloseState({ kind: "idle" });
        } catch (e) {
          setDiscloseState({
            kind: "error",
            message: e instanceof Error ? e.message : String(e),
          });
        }
      })();
      return;
    }

    // Mock mode: pretend it takes 10–12 s (matches Hunt's Identifying pacing).
    // Capture the current playerId now so an admin-bar impersonation switch
    // (or a wallet identity change) mid-wait can't redirect the write.
    if (myPlayerId) {
      const targetPlayerId = myPlayerId;
      const ms = 10000 + Math.floor(Math.random() * 2000);
      const deadline = Date.now() + ms;
      setDiscloseState({ kind: "pending", positions, deadline });
      setTimeout(() => {
        mockStore.disclose(targetPlayerId, positions);
        setSelected(new Set());
        setPreview(null);
        setDiscloseState({ kind: "idle" });
      }, ms);
    }
  };

  const disclosing = discloseState.kind === "pending" || discloseState.kind === "working";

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

      {readOnly && (
        <div className="mb-4 px-3 py-2 bg-warn/10 border border-warn/30 rounded text-warn text-xs leading-relaxed">
          <span className="font-mono uppercase tracking-widest text-[10px]">Read-only</span>
          <span className="ml-2">
            Disclose key not in this browser. You can watch your score and
            threshold pressure; you can't disclose this round. Re-register on
            the next round to play actively.
          </span>
        </div>
      )}

      <AddressGrid
        nibbles={nibbles}
        disclosed={disclosed}
        disclosedValues={disclosedValues}
        selected={selected}
        onClick={togglePosition}
        interactive={!eliminated && !disclosing && !gameEnded}
      />

      <div className="mt-6 flex items-end gap-8">
        <div>
          <div className="text-muted text-xs uppercase tracking-widest">Points</div>
          <div className="text-4xl font-mono text-ink tabular-nums leading-tight">
            {fmtNum(score)}
          </div>
          <div className="text-muted text-xs font-mono mt-1">
            {eliminated
              ? `frozen · ${count} disclosed`
              : `+${fmtNum(perMin)} / min · ${count} disclosed`}
          </div>
        </div>

        {!eliminated && !gameEnded && selected.size > 0 && (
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

      {!eliminated && game?.next_threshold_at !== undefined && !game.game_ended && (
        <ThresholdPanel
          threshold={game.threshold ?? 0}
          nextThresholdAt={game.next_threshold_at}
          epochSec={game.epoch_duration_seconds}
          count={count}
          nowSec={nowSec}
        />
      )}

      {gameEnded && finalRank ? (
        <GameOverMessage rank={finalRank.rank} total={finalRank.total} />
      ) : eliminated ? (
        <div className="mt-6 text-danger text-lg">
          You've been sniped! Your total points are{" "}
          <span className="text-ink not-italic tabular-nums font-mono">{fmtNum(score)}</span>.
        </div>
      ) : count === 0 ? (
        // No disclosures yet — the "you were / you disclosed / you are now"
        // shape would collapse (same number twice with a "0 digits" middle
        // line). Show the simpler single-line variant until the first disclose.
        <div className="mt-6 text-ink italic">
          You are one in{" "}
          <span className="text-accent not-italic tabular-nums">
            {game?.roster_size !== undefined ? fmtNum(game.roster_size) : currentSet ?? "—"}
          </span>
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
      ) : (
        <div className="mt-6 text-ink italic space-y-0.5">
          <div>
            You were one in{" "}
            <span className="text-muted not-italic tabular-nums">
              {game?.roster_size !== undefined ? fmtNum(game.roster_size) : "—"}
            </span>
            .
          </div>
          <div>
            You disclosed{" "}
            <span className="not-italic tabular-nums">{count}</span> digit{count === 1 ? "" : "s"}.
          </div>
          <div>
            You are now one in{" "}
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
        </div>
      )}

      {!eliminated && discloseState.kind === "pending" && (
        <Disclosing
          count={discloseState.positions.length}
          deadline={discloseState.deadline}
          nowSec={nowSec}
        />
      )}

      {!eliminated && discloseState.kind === "working" && (
        <DisclosingReal
          count={discloseState.positions.length}
          phase={discloseState.phase}
          txHash={discloseState.txHash}
        />
      )}

      {discloseState.kind === "error" && (
        <div className="mt-6 text-danger text-sm">
          {discloseState.message}{" "}
          <button
            onClick={() => setDiscloseState({ kind: "idle" })}
            className="ml-2 text-xs text-muted hover:text-ink underline underline-offset-2"
          >
            dismiss
          </button>
        </div>
      )}

      {!eliminated && !disclosing && !gameEnded && selected.size > 0 && (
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

function GameOverMessage({ rank, total }: { rank: number; total: number }) {
  const congrats = congratsFor(rank, total);
  return (
    <div className="mt-6 space-y-1">
      <div className="text-ink text-lg">
        Game finished. You finished{" "}
        <span className="text-accent font-mono tabular-nums">#{rank}</span>.
      </div>
      <div className="text-muted text-sm italic">{congrats}</div>
    </div>
  );
}

/** Short rank-flavoured one-liner. Picks the tightest matching bucket. */
function congratsFor(rank: number, total: number): string {
  if (rank === 1) return "🏆 Champion. You took the crown.";
  if (rank === 2) return "So close — second place.";
  if (rank === 3) return "Bronze. Solid run.";
  if (rank === total) return "Better luck next time.";
  return "Solid showing.";
}

function Disclosing({
  count,
  deadline,
  nowSec,
}: {
  count: number;
  /** Wall-clock ms at which the disclosure completes. */
  deadline: number;
  /** Fractional unix seconds, already ticking from the parent. */
  nowSec: number;
}) {
  // Math.ceil so we count "10, 9, …, 1" rather than landing on 0 for nearly a
  // full second before the disclose actually applies. Mirrors Hunt's Identifying.
  const remaining = Math.max(0, Math.ceil(deadline / 1000 - nowSec));
  return (
    <div className="mt-6 flex items-center gap-4">
      <div className="relative w-12 h-12 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-accent border-t-transparent animate-spin"></div>
        <span className="relative font-mono text-base text-ink tabular-nums">{remaining}</span>
      </div>
      <div>
        <div className="text-ink uppercase tracking-widest text-sm">Disclosing…</div>
        <div className="text-muted text-xs font-mono mt-0.5">
          {count} digit{count === 1 ? "" : "s"} pending
        </div>
      </div>
    </div>
  );
}

/** Real-mode disclose progress: prove (backend) → confirm (poll tx). No fixed
 * countdown — proving takes a variable time — so we show an indeterminate
 * spinner with the current phase and (once submitted) a tx link. */
function DisclosingReal({
  count,
  phase,
  txHash,
}: {
  count: number;
  phase: "proving" | "confirming";
  txHash?: string;
}) {
  return (
    <div className="mt-6 flex items-center gap-4">
      <div className="relative w-12 h-12 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-4 border-edge"></div>
        <div className="absolute inset-0 rounded-full border-4 border-accent border-t-transparent animate-spin"></div>
      </div>
      <div>
        <div className="text-ink uppercase tracking-widest text-sm">
          {phase === "proving" ? "Proving disclosure…" : "Confirming on-chain…"}
        </div>
        <div className="text-muted text-xs font-mono mt-0.5">
          {count} digit{count === 1 ? "" : "s"} ·{" "}
          {phase === "proving" ? "generating SNIP-36 proof" : "waiting for the tx"}
        </div>
        {txHash && (
          <a
            href={`https://starkscan.co/tx/${txHash}`}
            target="_blank"
            rel="noreferrer"
            className="text-accent text-xs font-mono underline underline-offset-2 break-all"
          >
            {txHash.slice(0, 14)}…
          </a>
        )}
      </div>
    </div>
  );
}

function ThresholdPanel({
  threshold,
  nextThresholdAt,
  epochSec,
  count,
  nowSec,
}: {
  threshold: number;
  /** Unix seconds at which the threshold next rises. */
  nextThresholdAt: number;
  /** Length of one epoch in seconds (= cadence between rises). */
  epochSec: number;
  /** "Me"'s disclosed_count. */
  count: number;
  /** Fractional unix seconds, ticking every 250 ms. */
  nowSec: number;
}) {
  const secsToRise = Math.max(0, Math.ceil(nextThresholdAt - nowSec));
  const nextThreshold = threshold + 1;
  // Active players can only have count >= threshold (anyone below is eliminated
  // at the rise). So "below" the upcoming step means count == threshold — they
  // need at least one more disclosure to survive the next rise.
  const above = count > threshold;

  if (above) {
    // Threshold reaches count+1 at this rise (and eliminates the player then).
    const safeUntilUnixSec = nextThresholdAt + (count - threshold) * epochSec;
    return (
      <div className="mt-6 text-success text-sm">
        You're above the threshold until{" "}
        <span className="font-mono text-ink tabular-nums">{fmtClock(safeUntilUnixSec)}</span>.
      </div>
    );
  }

  const digitsNeeded = nextThreshold - count;
  return (
    <div className="mt-6 text-warn text-sm leading-snug">
      Minimum required disclosure is rising to{" "}
      <span className="font-mono text-ink tabular-nums">{nextThreshold}</span> in{" "}
      <span className="font-mono text-ink tabular-nums">{fmtCountdown(secsToRise)}</span>.
      <br />
      You need to disclose{" "}
      <span className="font-mono text-ink tabular-nums">{digitsNeeded}</span>{" "}
      digit{digitsNeeded === 1 ? "" : "s"} before then.
    </div>
  );
}

/** "1:23" countdown from a seconds-remaining integer. */
function fmtCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** "13:42:17" wall-clock (local time) from a unix-seconds value. */
function fmtClock(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return (
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0") +
    ":" +
    String(d.getSeconds()).padStart(2, "0")
  );
}

function AddressGrid({
  nibbles,
  disclosed,
  disclosedValues,
  selected,
  onClick,
  interactive,
}: {
  nibbles: string[];
  disclosed: Set<number>;
  disclosedValues: Map<number, number>;
  selected: Set<number>;
  onClick: (pos: number) => void;
  /** When false (e.g. eliminated player), no cell is clickable; hover affordances drop. */
  interactive: boolean;
}) {
  // 63 nibbles across — split into rows of 21 for readability.
  const rowSize = 21;
  const rows: number[][] = [];
  for (let i = 0; i < nibbles.length; i += rowSize) {
    rows.push(Array.from({ length: rowSize }, (_, j) => i + j).filter((p) => p < nibbles.length));
  }

  return (
    <div className="font-mono text-2xl flex flex-col items-center">
      {rows.map((row, ri) => (
        <div key={ri} className="flex gap-0.5 mb-1 items-center">
          {/* Leading "0x" on row 0; invisible placeholder of the same width on
              subsequent rows so all three rows stay column-aligned. */}
          <span
            className={
              "w-8 h-10 flex items-center justify-center font-mono text-lg text-muted select-none" +
              (ri === 0 ? "" : " invisible")
            }
            aria-hidden={ri !== 0}
          >
            0x
          </span>
          {row.map((pos) => {
            const ch = nibbles[pos];
            const isDisc = disclosed.has(pos);
            const isSel = selected.has(pos);
            const clickable = interactive && !isDisc;
            const cls = [
              "relative w-8 h-10 flex items-center justify-center rounded select-none transition-colors",
              "border",
              isDisc
                ? "bg-danger/25 border-danger/50 text-ink"
                : isSel
                  ? "bg-success/25 border-success/60 text-ink"
                  : "bg-edge/40 border-edge text-ink",
              clickable ? "cursor-pointer hover:border-muted" : "",
            ].join(" ");
            return (
              <button
                key={pos}
                type="button"
                onClick={() => onClick(pos)}
                className={cls}
                title={`position ${pos}${isDisc ? ` · disclosed (=${disclosedValues.get(pos)?.toString(16)})` : ""}`}
                disabled={!clickable}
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
