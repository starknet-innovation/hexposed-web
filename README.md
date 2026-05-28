# Hexposed Web

React + Vite + TypeScript + Tailwind frontend for the Hexposed casual
(bounded-roster) game. Reads/writes against the [`hexposed-backend`][backend].

## Layout

```
┌────────────────────────────────┬────────────┐
│  PlayerInfo (you)              │            │
│  full address grid, score,     │            │
│  disclosure preview            │ Leaderboard│
├────────────────────────────────┤            │
│  Hunt (opponents)              │            │
│  player_id + candidate cloud   │            │
│  identifying animation         │            │
└────────────────────────────────┴────────────┘
```

## Dev

By default the frontend runs in **mock mode** — an entirely in-browser game
with 5 simulated players, no backend or on-chain interaction. Use this to
experiment with the UX:

```bash
npm install
npm run dev    # http://127.0.0.1:5173
```

A top admin bar lets you impersonate any of the five players, advance the
disclosure threshold (auto-eliminates anyone below it), and reset the whole
simulation to zero.

To talk to the **real backend** instead (against the live mainnet contract),
set both flags:

```bash
VITE_USE_REAL_BACKEND=1 npm run dev
```

```bash
# In one shell — backend on :8080
cd ../hexposed-backend
HEXPOSED_CONTRACT=0x02093ce1…0b1e5 \
STARKNET_RPC_URL=<your mainnet RPC, e.g. https://starknet-mainnet.g.alchemy.com/...> \
STARKSCAN_API_KEY=mzk_live_… STARKSCAN_BASE_URL=…/api/v1 STARKSCAN_CHAIN=SN_MAIN \
INDEXER_START_BLOCK=10049267 \
PROVER_BASE_URL=http://localhost:9 PROVER_API_KEY=unused \
OPERATOR_TOKEN=devtoken BIND_ADDR=127.0.0.1:8080 cargo run
```

`VITE_DEV_BACKEND` overrides the Vite proxy target if your backend isn't on
`127.0.0.1:8080`.

## Status

**Mock mode (default):** entirely in-browser. Fully playable:
- 5 simulated players (Alice/Bob/Carol/Dave/Eve) with starting disclosures and
  scores accumulating live.
- The admin bar (top) impersonates any of them, advances the threshold
  (auto-eliminates below), or resets the world.
- Disclose, hunt, and snipe all mutate the in-memory store so the simulation
  visibly evolves: scores rebase on flush, anonymity sets shrink, eliminated
  players freeze. See `src/mock/`.

**Real-backend mode (`VITE_USE_REAL_BACKEND=1`):** reads are wired live against
the mainnet contract via the backend (`/v1/leaderboard`, `/v1/player/:id`,
`/v1/anonymity/:id`, `/v1/anonymity/preview`). Sortable leaderboard, real-time
client-side score ticking, disclosure preview all work.
- `Disclose` shows the would-be payload but doesn't sign — needs the burner-key
  + SNIP-36 in-browser signing story (open question).
- `Snipe them` shows the would-be `identify_player(claimed_address, player_id)`
  call but doesn't send — this one is just a plain invoke (no proof), so it can
  go through `get-starknet` (Argent/Braavos) once wallet is wired.

## Build

```
npm run build   # tsc -b && vite build → dist/
```

[backend]: ../hexposed-backend
