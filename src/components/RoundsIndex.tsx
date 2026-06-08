// Default "/" — the game's landing page: a marketing intro plus a directory of
// rounds grouped by state (live games first, then open-for-registration, then a
// separate "Past rounds" category). Each card links to that round's route
// (`/N`), which renders the right flow for the round's phase.

import { Link } from "react-router-dom";
import { SiteHeader } from "./SiteHeader";
import type { HeaderRound } from "./SiteHeader";
import { useLocalProving } from "../hooks/useLocalProving";
import { useNowTick, usePolling } from "../hooks/usePolling";
import { useWallet } from "../hooks/useWallet";
import { api, type FactoryInfo } from "../lib/api";
import { roundDisplay, type RoundDisplay } from "../lib/rounds";

export function RoundsIndex() {
  const wallet = useWallet();
  const lp = useLocalProving();
  const nowSec = useNowTick(250);
  const { data: factoryInfo, err } = usePolling<FactoryInfo>(() => api.factory(), 5000, []);

  const displays: RoundDisplay[] = (factoryInfo?.rounds ?? [])
    .map((r) => roundDisplay(r, nowSec))
    .sort((a, b) => b.roundNumber - a.roundNumber);

  // Grouping: live (in play) first, then open-for-registration, then past.
  const live = displays.filter((d) => d.phase === "play");
  const open = displays.filter((d) => !d.gameEnded && d.phase !== "play");
  const past = displays.filter((d) => d.gameEnded);

  const openRounds: HeaderRound[] = [...live, ...open].map((d) => ({
    roundNumber: d.roundNumber,
    phase: d.phase,
    playerCount: d.playerCount,
    totalPlayers: d.totalPlayers,
    threshold: d.threshold,
  }));

  return (
    <div className="min-h-screen w-full bg-bg text-ink flex flex-col">
      <SiteHeader
        rounds={openRounds}
        nowSec={nowSec}
        wallet={wallet}
        dinner={lp.dinner}
        useLocalProving={lp.enabled}
        onToggleLocalProving={lp.setEnabled}
      />

      <main className="flex-1 overflow-auto px-6 py-10">
        <div className="max-w-4xl mx-auto space-y-10">
          <Hero />

          {err && <p className="text-danger text-xs font-mono">/v1/factory: {err}</p>}

          {displays.length === 0 ? (
            <p className="text-muted text-sm italic">
              {factoryInfo ? "No rounds yet — check back soon." : "Loading rounds…"}
            </p>
          ) : (
            <>
              <RoundSection
                title="Live now"
                accent="text-success"
                rounds={live}
                empty="No game in play right now."
              />
              <RoundSection
                title="Open for registration"
                accent="text-accent"
                rounds={open}
                empty="No round is taking registrations right now."
              />
              {past.length > 0 && (
                <RoundSection title="Past rounds" accent="text-muted" rounds={past} />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Hero() {
  return (
    <header className="space-y-4">
      <h1 className="text-ink text-4xl font-semibold tracking-widest uppercase">Hexposed</h1>
      <p className="text-ink text-lg leading-relaxed">
        A hide-and-seek game of on-chain privacy. You join a round with a{" "}
        <span className="text-accent">secret identity</span> and earn points the longer you
        survive — but the only way to score faster is to{" "}
        <span className="text-accent">reveal digits of your secret</span>, and every digit you
        expose narrows the crowd you're hiding in.
      </p>
      <p className="text-muted leading-relaxed">
        Hunters race to pin down your secret from what you've disclosed. Reveal too much and
        someone snipes you out of the game. Reveal too little and you fall below the rising
        threshold and get knocked out anyway. Outlast everyone — or bank the highest score before
        you're <span className="text-ink">hexposed</span>.
      </p>
      <ul className="text-muted text-sm leading-relaxed grid sm:grid-cols-3 gap-3 pt-2">
        <li className="bg-panel border border-edge rounded p-3">
          <span className="text-ink font-semibold block mb-1">1 · Join secretly</span>
          Your wallet proves a private identity — nobody sees who you are.
        </li>
        <li className="bg-panel border border-edge rounded p-3">
          <span className="text-ink font-semibold block mb-1">2 · Disclose to earn</span>
          Reveal hex digits to multiply your points — at the cost of anonymity.
        </li>
        <li className="bg-panel border border-edge rounded p-3">
          <span className="text-ink font-semibold block mb-1">3 · Hunt & survive</span>
          Identify rivals from their leaks; avoid being identified yourself.
        </li>
      </ul>
      <p className="text-muted text-xs">Pick a round below.</p>
    </header>
  );
}

function RoundSection({
  title,
  accent,
  rounds,
  empty,
}: {
  title: string;
  accent: string;
  rounds: RoundDisplay[];
  empty?: string;
}) {
  return (
    <section className="space-y-3">
      <h2 className={`text-sm uppercase tracking-widest font-semibold ${accent}`}>
        {title} <span className="text-muted">({rounds.length})</span>
      </h2>
      {rounds.length === 0 ? (
        empty ? (
          <p className="text-muted text-xs italic">{empty}</p>
        ) : null
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rounds.map((d) => (
            <RoundCard key={d.roundNumber} round={d} />
          ))}
        </div>
      )}
    </section>
  );
}

function RoundCard({ round }: { round: RoundDisplay }) {
  const { roundNumber, phase, playerCount, threshold } = round;
  const cta =
    phase === "registration"
      ? "Register →"
      : phase === "play"
        ? "Play →"
        : phase === "ended"
          ? "Final ranking →"
          : "View →";

  return (
    <Link
      to={`/${roundNumber}`}
      className="block bg-panel border border-edge rounded p-5 space-y-3 hover:border-accent transition-colors"
    >
      <div className="flex items-baseline justify-between">
        <span className="text-ink text-lg font-mono tabular-nums">Round {roundNumber}</span>
        <StatusBadge phase={phase} />
      </div>

      <dl className="text-sm space-y-1">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted text-xs uppercase tracking-widest">
            {phase === "registration" ? "Registered" : "Players"}
          </dt>
          <dd className="text-ink font-mono tabular-nums">
            {playerCount !== undefined ? playerCount : "—"}
          </dd>
        </div>
        {phase !== "registration" && phase !== undefined && (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted text-xs uppercase tracking-widest">Threshold</dt>
            <dd className="text-ink font-mono tabular-nums">
              {threshold !== undefined ? threshold : "—"}
            </dd>
          </div>
        )}
      </dl>

      <div className="text-accent text-xs uppercase tracking-widest font-semibold">{cta}</div>
    </Link>
  );
}

function StatusBadge({ phase }: { phase?: RoundDisplay["phase"] }) {
  if (phase === "registration")
    return (
      <span className="text-accent text-xs uppercase tracking-widest font-semibold">
        ● Registration
      </span>
    );
  if (phase === "play")
    return (
      <span className="text-success text-xs uppercase tracking-widest font-semibold">
        ● Live now
      </span>
    );
  if (phase === "ended")
    return <span className="text-muted text-xs uppercase tracking-widest">● Ended</span>;
  return null;
}
