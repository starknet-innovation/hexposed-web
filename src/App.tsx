import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Hunt } from "./components/Hunt";
import type { TargetStats } from "./components/Hunt";
import { Landing } from "./components/Landing";
import { Leaderboard } from "./components/Leaderboard";
import { OperatorConsole } from "./components/OperatorConsole";
import { PlayerInfo } from "./components/PlayerInfo";
import { RegisterPanel } from "./components/RegisterPanel";
import { SetMe } from "./components/SetMe";
import { SiteHeader } from "./components/SiteHeader";
import { WaitingPanel } from "./components/WaitingPanel";
import { api, loadMe, saveMe } from "./lib/api";
import { computePlayerId } from "./lib/poseidon";
import type { AnonymityDto, FactoryInfo, Leaderboard as LB, Me, PlayerDto } from "./lib/api";
import { useNowTick, usePolling } from "./hooks/usePolling";
import { useMockVersion } from "./hooks/useMockStore";
import { useRegistration } from "./hooks/useRegistration";
import { useWallet } from "./hooks/useWallet";
import { ratePerMin } from "./lib/score";
import { mockStore } from "./mock/store";

// Mock mode is the default; toggle off by setting VITE_USE_REAL_BACKEND=1.
const USE_REAL = (import.meta.env.VITE_USE_REAL_BACKEND as string | undefined) === "1";

function App() {
  // Routes share the same App so the polling/game state survives navigation;
  // the path only gates which body renders. "/" is the public landing/game
  // view; "/operator" is the V0 factory operator console (separate page,
  // returns early).
  const { pathname } = useLocation();

  // Operator console is its own page — short-circuit before we set up game
  // polling, registration, leaderboard etc. (it has its own data flow).
  if (pathname === "/operator") {
    return (
      <div className="min-h-screen w-full bg-bg text-ink flex flex-col">
        <OperatorConsole />
      </div>
    );
  }

  const wallet = useWallet();
  const reg = useRegistration();
  const storeVersion = useMockVersion();

  // Base `me` follows the AdminBar's impersonation in mock mode and
  // localStorage in real mode. When the wallet user is actively in their
  // registered round, the effective `me` is overridden below to the
  // derived round-secret address.
  const [baseMe, setBaseMe] = useState<Me>(() => (USE_REAL ? loadMe() : derivedMe()));
  useEffect(() => {
    if (USE_REAL) return;
    setBaseMe(derivedMe());
  }, [storeVersion]);

  const [editing, setEditing] = useState(false);
  const [huntTargetId, setHuntTargetId] = useState<string | null>(null);

  const nowSec = useNowTick(250);
  // Mock store mutates instantly — re-poll on storeVersion so the UI doesn't
  // wait for the next interval. Tighter interval in mock for a snappier feel.
  const pollMs = USE_REAL ? 3000 : 500;

  // Leaderboard polls first — it doesn't need `me`, but `me` derivation
  // depends on the round number it carries, so we declare it before the
  // me-dependent polls below.
  const { data: lb, err: lbErr } = usePolling<LB>(() => api.leaderboard(), pollMs, [storeVersion]);

  const players = lb?.players ?? [];
  const game = lb?.game ?? null;
  const currentRound = game?.round_number;

  // Factory polling — gives us the active game contract + relayer address +
  // factory address. Needed by the V0 wallet-in-proof register flow (the
  // SNIP-9 OutsideExecution payload's caller is the relayer, target is the
  // round's game). Cheaper poll than the leaderboard since the factory state
  // changes infrequently.
  const { data: factoryInfo } = usePolling<FactoryInfo>(() => api.factory(), 10_000, []);
  const activeRound = factoryInfo?.rounds.find(
    (r) => r.round_number === (currentRound ?? -1),
  );
  const registerCtx = useMemo(() => {
    if (!factoryInfo || !activeRound || !factoryInfo.relayer_address) return null;
    return {
      factoryAddress: factoryInfo.address,
      gameContract: activeRound.game,
      relayerAddress: factoryInfo.relayer_address,
      chainId: "SN_MAIN" as const, // backend pinning ensures the demo runs on mainnet.
    };
  }, [factoryInfo, activeRound]);

  // Registration lifecycle:
  //   - none / signing / round in future → register or wait
  //   - registered for the current round → "me" is the derived address
  //   - registered for a round in the past → stale; clear and fall back to register
  const isRegistered = reg.status === "ready" && reg.data !== null;
  const isWaitingForRound =
    isRegistered && currentRound !== undefined && reg.data!.roundNumber > currentRound;
  const isInOwnRound =
    isRegistered && currentRound !== undefined && reg.data!.roundNumber === currentRound;

  // Drop a stale registration once the round number has advanced past it.
  useEffect(() => {
    if (
      reg.status === "ready" &&
      reg.data !== null &&
      currentRound !== undefined &&
      reg.data.roundNumber < currentRound
    ) {
      reg.clear(wallet.address ?? undefined);
    }
  }, [reg, currentRound, wallet.address]);

  // V0: hydrate from localStorage when the user opens the page on a
  // registration that already exists. Idempotent; only runs once per
  // (wallet, round) tuple.
  useEffect(() => {
    if (reg.status !== "idle") return;
    if (!wallet.address || !factoryInfo || currentRound === undefined) return;
    reg.restoreFromStorage(wallet.address, factoryInfo.address, currentRound);
  }, [reg, wallet.address, factoryInfo, currentRound]);

  // V0 read-only mode: connected, the leaderboard shows a joined player whose
  // owner is our wallet, but we don't have its secret in this browser. They
  // can watch but can't disclose.
  const onChainPlayer = useMemo(() => {
    if (!wallet.address) return null;
    const me = wallet.address.toLowerCase();
    return (
      players.find((p) => (p.owner ?? "").toLowerCase() === me) ?? null
    );
  }, [wallet.address, players]);
  const isReadOnly =
    !!wallet.address && !!onChainPlayer && reg.status === "idle";

  // When the user is actively playing in their registered round, the derived
  // address is their identity; otherwise fall back to the impersonation-driven
  // base. Memoised so the polls below get a stable identity object.
  const me = useMemo<Me>(() => {
    if (isInOwnRound) {
      // `derivedAddress` is the secret — what hunters disclose nibbles of (so
      // it's the grid `address`). The on-chain id is Poseidon([secret]); use it
      // for every player read (player/anonymity), not the raw secret.
      const secret = reg.data!.derivedAddress;
      return { player_id: computePlayerId(secret), address: secret };
    }
    if (isReadOnly && onChainPlayer) {
      // V0 read-only: we know our player_id from the leaderboard (owner ==
      // walletAddress), but we don't have the secret to reveal `address`.
      // Hunt UI doesn't need the address either — only PlayerInfo's grid
      // does, and it will render placeholders when address is the player_id.
      return { player_id: onChainPlayer.player_id, address: onChainPlayer.player_id };
    }
    return baseMe;
  }, [isInOwnRound, isReadOnly, onChainPlayer, reg.data, baseMe]);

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

  // On "/" without a wallet, `me` is the mock-impersonated default (Alice) —
  // but the visitor isn't actually any player, so we shouldn't apply the
  // "can't hunt yourself" gates. The guard only matters once a wallet is
  // connected.
  const meIsSelf = wallet.address !== null;

  // Hunting yourself is meaningless — drop the target if it matches `me`.
  useEffect(() => {
    if (meIsSelf && huntTargetId === me.player_id) setHuntTargetId(null);
  }, [meIsSelf, huntTargetId, me.player_id]);

  // When impersonation changes (mock mode), clear any in-progress hunt so we
  // don't accidentally hunt "ourselves" mid-action.
  useEffect(() => {
    if (USE_REAL) return;
    setHuntTargetId(null);
  }, [me.player_id]);

  const onSelectPlayer = (id: string) => {
    if (meIsSelf && id === me.player_id) return;
    setHuntTargetId(id);
  };

  const onSaveMe = (m: Me) => {
    saveMe(m);
    setBaseMe(m);
    setEditing(false);
    setHuntTargetId(null);
  };

  const onRegisterClick = () => {
    if (!wallet.account || !wallet.address || currentRound === undefined) return;
    if (!registerCtx) return; // factory data still loading
    // V0 wallet-in-proof: generate a random secret locally, sign the SNIP-9
    // OutsideExecution wrapping prove_join(secret), POST to backend. Backend
    // wraps in relayer outer + lands Tx B; player_owner = your wallet.
    void reg.register(wallet.account, wallet.address, currentRound, registerCtx);
  };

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
      eliminated: entry.status === "eliminated",
    };
  }, [huntTargetId, players, game]);

  // The playerId the Disclose action should target. In mock mode this is
  // simply `me.player_id` (either the impersonated mock's playerId or the
  // wallet-registered user's derived address). In real mode it's null —
  // PlayerInfo falls back to a TODO toast.
  const myPlayerId = USE_REAL ? null : me.player_id;

  // What to show on "/" depends on a small state machine:
  //   - no wallet                       → Landing (or read-only Hunt preview on row click)
  //   - wallet, on-chain but no secret  → game grid in read-only mode
  //   - wallet, registered              → game grid (active)
  //   - wallet, waiting for round       → WaitingPanel
  //   - wallet, otherwise               → RegisterPanel
  // V0 registration phase: the game is created in REGISTRATION and only enters
  // PLAY when the operator triggers it. A player registered for the current
  // round still can't disclose until then, so they wait. `play_started` is
  // optional (the mock omits it) — treat a missing value as "play started" so
  // mock mode behaves exactly as before.
  const inRegistration = game?.play_started === false;
  const registeredForCurrent = isInOwnRound || isReadOnly;

  const showLanding = !wallet.address;
  const showRegister = wallet.address !== null && !isRegistered && !isReadOnly && !isWaitingForRound;
  // Wait either for a future round (legacy) or for the operator to start the
  // current round we're registered in.
  const showWaiting = isWaitingForRound || (registeredForCurrent && inRegistration);
  const showGameGrid = registeredForCurrent && !inRegistration;

  return (
    <div className="h-screen w-screen flex flex-col bg-bg text-ink overflow-hidden">
      <SiteHeader
        threshold={game?.threshold}
        roundNumber={game?.round_number}
        roundEndsAt={game?.round_ends_at}
        nowSec={nowSec}
        phase={game?.phase}
        wallet={wallet}
      />

      {showGameGrid ? (
        <div className="flex-1 grid grid-cols-[1fr_25%] grid-rows-[2fr_1fr] min-h-0">
          <div className="row-span-1 col-start-1 min-h-0 border-b border-edge">
            <PlayerInfo
              game={game}
              players={players}
              me={me}
              meState={meState}
              myAnonymity={myAnon}
              nowSec={nowSec}
              myPlayerId={myPlayerId}
              discloseSecret={isInOwnRound && reg.data ? reg.data.derivedAddress : null}
              onEditMe={() => setEditing(true)}
              readOnly={isReadOnly}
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
      ) : (
        // Two-column layout shared by Landing / RegisterPanel / WaitingPanel.
        // The LEFT column mirrors the game grid's shape: when a leaderboard
        // row is selected for a (read-only) Hunt, the main panel stays on top
        // and Hunt drops into the bottom row — so the connect / register
        // affordance keeps its place rather than getting replaced.
        <div className="flex-1 grid grid-cols-[1fr_25%] min-h-0">
          <div
            className={
              "col-start-1 min-h-0 grid " +
              (huntTargetId ? "grid-rows-[2fr_1fr]" : "grid-rows-1")
            }
          >
            <div
              className={
                "row-start-1 col-start-1 min-h-0 " + (huntTargetId ? "border-b border-edge" : "")
              }
            >
              {showLanding ? (
                <Landing
                  game={game}
                  players={players}
                  nowSec={nowSec}
                  onConnect={wallet.connect}
                  busy={wallet.busy}
                />
              ) : showWaiting ? (
                <WaitingPanel
                  registeredRound={reg.data?.roundNumber ?? currentRound ?? 0}
                  derivedAddress={reg.data?.derivedAddress}
                  walletAddress={reg.data?.walletAddress ?? wallet.address ?? undefined}
                  registeredCount={game?.active_player_count}
                  epochDurationSeconds={game?.epoch_duration_seconds}
                  thresholdGrowthPerEpoch={game?.threshold_growth_per_epoch}
                  k={game?.k}
                  joinTxHash={reg.data?.joinTxHash}
                />
              ) : showRegister ? (
                <RegisterPanel
                  currentRound={currentRound ?? 0}
                  nextRound={currentRound ?? 0}
                  onRegister={onRegisterClick}
                  signing={reg.status === "signing" || reg.status === "joining"}
                  joining={reg.status === "joining"}
                  confirming={reg.status === "confirming"}
                  joinTxHash={reg.data?.joinTxHash}
                  onCancel={() => reg.clear(wallet.address ?? undefined)}
                  error={reg.error}
                  registrationPhase={inRegistration}
                />
              ) : null}
            </div>

            {huntTargetId && (
              <div className="row-start-2 col-start-1 min-h-0">
                <Hunt
                  targetId={huntTargetId}
                  anonymity={targetAnon}
                  meAddress=""
                  targetStats={targetStats}
                  readOnly
                />
              </div>
            )}
          </div>

          <div className="col-start-2 min-h-0">
            <Leaderboard
              game={game}
              players={players}
              nowSec={nowSec}
              meId={showLanding ? "" : me.player_id}
              selectedId={huntTargetId}
              onSelect={onSelectPlayer}
            />
          </div>
        </div>
      )}

      {editing && showGameGrid && (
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
