# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

Dinoz is a deterministic, **server-authoritative** endless runner (Chrome-Dino
style) whose real product is the architecture, not the game. It's a tiny
Gym-like environment over WebSocket: the same protocol is spoken by a human in
the browser, a heuristic bot, an LLM, or a future RL policy — and **the engine
never knows who is playing** (there is no `if (agent)` anywhere). TypeScript
monorepo using npm workspaces. Read `README.md` for the full design rationale.

## Commands

```bash
npm install                       # install all workspaces
npm test                          # run all tests across every workspace (deterministic, no network)
npm run build                     # build all workspaces (client is the only one that emits)

./scripts/start.sh                # human mode: server (watch) + client → http://127.0.0.1:5173
DINOZ_MODE=llm ./scripts/start.sh # LLM plays, browser spectates (needs GROQ_API_KEY in .env)
./scripts/start.sh --stop         # just free ports 3100 / 5173 and exit

npm run dev:server                # server alone, watch mode (tsx watch)
npm run dev:client                # client alone (vite)
npm run agent:heuristic           # run reference bot against a running server
npm run agent:llm                 # run LLM agent against a running server
```

**Run a single test file** (each workspace's `test` script is `tsx --test`, so
append the path after `--`):

```bash
npm -w @dinoz/server run test -- src/core/engine.test.ts
npm -w @dinoz/protocol run test -- src/protocol.test.ts
```

`tsx` runs `.ts` directly — there is **no build step to run the server or
agents**. `tsconfig.base.json` sets `allowImportingTsExtensions`, so all
intra-repo imports use explicit `.ts` extensions (e.g.
`import { GameEngine } from './GameEngine.ts'`). Keep that convention.

## Workspace layout & dependency direction

```
protocol/         @dinoz/protocol — the stable public JSON contract (types + guards). Zero deps.
server/
  src/core/       pure deterministic engine (no I/O, no timers, no network, no async)
  src/session/    tick loop, canonical session, action relay, lifecycle
  src/ws/         transport: message validation, pure seating rule, connection → seat
  src/index.ts    composition root; reads DINOZ_MODE once
client/           dumb browser client: transport + presentation only (Vite; no game logic)
agents/
  sdk/            Policy · AgentPlayer (replay-until-new) · AgentClient
  heuristic/      reference obstacle-avoider (proves playability headlessly)
  llm/            LlmAgent + GroqPolicy (prompt/response trace shipped as opaque meta)
  rl/             stub for a future training harness
```

Everything depends on `@dinoz/protocol`; nothing depends on the server core
except tests. Agents depend on `@dinoz/agent-sdk`, never on the server. The
protocol is the seam that lets a future agent in another language re-implement
these JSON shapes with zero engine changes.

## Invariants that must not be broken

These are load-bearing design decisions. Violating one reintroduces bugs the
project deliberately removed.

1. **The engine core is pure.** Nothing in `server/src/core/` may use the
   network, DOM, timers, `Date.now()`, randomness outside the seeded RNG
   (`core/rng.ts`), or `async`. Contract: identical seed + identical action
   sequence ⇒ byte-identical snapshot sequence (unit-tested). All randomness
   flows through the seeded RNG; the spawner's countdown is the only other
   hidden state.

2. **`DINOZ_MODE` (`human` | `llm`) is fixed at server boot** (`server/src/index.ts`)
   and is the single source of truth for who may drive. There is **no runtime
   mode toggle** — an earlier design allowed runtime negotiation and it produced
   session races. To change modes, restart the server.

3. **Seating is a pure function** — `seatFor(mode, role, spectatorFlag)` in
   `server/src/ws/seating.ts`. A connection's `spectator` flag can only *demote*
   a would-be driver; it can never claim the driver seat. Everyone shares **one
   canonical session** (`CANONICAL_SESSION_ID = 'game'` in `ws/wsServer.ts`), so
   a driver and spectator can never land in different games. Client-requested
   session ids are ignored.

4. **Jumps are edge-triggered at the session** (`GameSession.step()`): a pending
   action is applied exactly once, then reverts to `Idle`. A held key or a
   repeated agent action can't make the player hover, yet every deliberate jump
   fires. This is what makes the game robust for a latency-limited agent that
   never sends `Idle` between obstacles.

5. **The tick loop never awaits** the network, an agent, or rendering. A slow
   actor never stalls the simulation — the last action keeps being applied until
   a new one arrives, so latency is a difficulty parameter (`AgentPlayer` in
   `agents/sdk` implements this replay-until-new behavior for policies).

6. **Snapshots are immutable and leak no internal fields.** `getSnapshot()`
   returns a frozen projection — no spawn timers, no `scored` flags, no RNG
   state. Consumers (renderer, policies) only ever see the public `Snapshot`.

7. **`meta` is opaque.** Actors attach arbitrary context (e.g. an LLM's
   prompt/response trace); the server relays it verbatim as `peerAction` to
   other connections and never reads it.

## Deterministic tick order

`GameEngine.tick()` runs a fixed, tested sequence:

```
resolve jump → spawn → move → collide → score → cull off-screen → advance tick
```

## Game rules (locked)

Grid-based, integer coordinates, no floating point in the engine (the *client*
interpolates for smooth rendering only). Dino is 1×1 at fixed `x = 4`,
`y ∈ {0 ground, 1 airborne}`. Obstacles move left 1 unit/tick. `JumpShort` =
`shortJumpTicks` airborne, `JumpLong` = `longJumpTicks`; while airborne input is
ignored except a one-time short→long extend. +1 score when an obstacle fully
passes the player; game over when an obstacle cell sits at `x = 4` with matching
`y`. All tunable constants live in `server/src/core/Config.ts` (`DEFAULT_CONFIG`)
— difficulty balancing only ever touches that file.

## The LLM agent

An independent process (`agents/llm`) that connects over the same WebSocket as
the browser with `role: "agent"`. `GroqPolicy` pre-computes `nearestDistance`
and `groupAhead` so the model does rule-following, not geometry. The action is
extracted with a strict `\b(Idle|JumpShort|JumpLong)\b` match and defaults to
`Idle` on any malformed reply (never crashes). Because model calls are slower
than a human tick, `llm` mode runs the session at `DINOZ_LLM_TICK_HZ` (default 5)
instead of the default 10 Hz. See `README.md` for the exact request/response
payloads.

## Environment

`.env` (auto-loaded by `scripts/start.sh`; git-ignored):

```bash
GROQ_API_KEY=…                    # required only for DINOZ_MODE=llm
GROQ_MODEL=llama-3.3-70b-versatile
DINOZ_MODE=human|llm
```

Runtime knobs: `PORT` (default 3100), `DINOZ_LLM_TICK_HZ` (default 5),
`DINOZ_DEBUG=1` (verbose per-tick and per-decision logs; auth headers are never
logged). The client's Vite dev server proxies `/ws` → `ws://127.0.0.1:3100`.
