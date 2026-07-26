# Dinoz — a deterministic, server-authoritative endless runner

Dinoz is **not** just a browser game. It is a small, deterministic game
**environment** (think a tiny Gym over WebSocket) whose first implementation
happens to be a Chrome-Dino-style runner. The architecture is the product: the
same protocol is spoken by a human in the browser, a heuristic bot, an RL
policy, or an LLM — and **the engine never knows who is playing.**

- **Server-authoritative:** the server is the only source of truth. It simulates
  physics, spawns obstacles, detects collisions, scores, advances time, and
  generates all randomness.
- **Dumb client:** the browser only renders snapshots, captures input, and sends
  actions. Delete the renderer and the game still runs.
- **Deterministic core:** identical seed + identical action sequence ⇒ identical
  snapshots. No wall-clock, no async, no I/O inside `server/src/core`.
- **Actor-agnostic:** every actor produces the same `Action`; every consumer
  receives the same `Snapshot`. No `if (agent)` anywhere.

TypeScript monorepo (npm workspaces): `protocol/`, `server/`, `client/`,
`agents/{sdk,heuristic,llm,rl}`.

---

## Demo

First an LLM learned to **play** the dino (v1); then it learned to **out-run it
at full speed** by planning ahead (v2). Both demos *(click a thumbnail to watch)*:

<table align="center">
  <tr>
    <td align="center" width="50%">
      <a href="https://youtu.be/ctT2hxYgH44" target="_blank" rel="noopener">
        <img src="https://img.youtube.com/vi/ctT2hxYgH44/maxresdefault.jpg" width="410"
             alt="Dinoz v1 — the first build, an LLM plays (click to watch)" />
      </a>
      <br /><b>▶ v1</b> — the first build, <i>an LLM plays</i>
    </td>
    <td align="center" width="50%">
      <a href="https://youtu.be/77NGUSj_GAE" target="_blank" rel="noopener">
        <img src="https://img.youtube.com/vi/77NGUSj_GAE/maxresdefault.jpg" width="410"
             alt="Dinoz v2 — an LLM out-runs the dino at full speed (click to watch)" />
      </a>
      <br /><b>▶ v2</b> — the LLM plans ahead &amp; <b>out-runs the dino</b> <i>(full speed)</i>
    </td>
  </tr>
</table>

Inside the browser: the classic Chrome-dino sprites and a live performance HUD…

<p align="center">
  <img src="docs/screenshot-game.png" alt="Dinoz gameplay with live performance HUD" width="700" />
</p>

…and a **fully observable** decision loop — the input **series** of upcoming
obstacles (each with its exact arrival tick), the model's structured **plan** (a
jump scheduled per obstacle), and every fired jump on a timeline:

<p align="center">
  <img src="docs/screenshot-inspector.png" alt="Dinoz model inspector — structured input series, timed plan JSON, and decision timeline" width="430" />
</p>

---

## Quick start

```bash
npm install

# Human plays in the browser (default):
./scripts/start.sh                 # → http://127.0.0.1:5173

# Watch the LLM play (requires GROQ_API_KEY in .env):
DINOZ_MODE=llm ./scripts/start.sh  # browser spectates; agent drives
```

`scripts/start.sh` auto-loads `.env`, frees stale ports, runs the server in
watch mode, serves the client, and (in `llm` mode) launches the LLM agent once
the server is up.

Controls: **Space / ↑** jump · hold for a longer float · **R** restart.

Run the test suite (deterministic, no network): `npm test`.

---

## Mode is fixed at boot (no runtime toggle)

The single most important design decision: **`DINOZ_MODE` (`human` | `llm`) is
read once, at server boot, and is the single source of truth for who may drive
the game.** There is no runtime mode switch. This is deliberate — an earlier
design let the browser toggle modes and negotiate sessions at runtime, which
produced races (the toggle appeared "stuck", or startup landed in the wrong
mode). Fixing the mode at boot removes all of that: with mode constant, seating
is a **pure function** and nothing can be negotiated (or raced) at runtime.

```
seat = f(server_mode, connection_role)      // server/src/ws/seating.ts

  human mode → role 'human' drives; everything else spectates
  llm   mode → role 'agent' drives; browsers are seated as spectators
```

A connection's `spectator` flag can only **demote** a would-be driver; it can
never claim the driver seat. Everyone shares **one canonical session** per
server, so a driver and a spectator can never land in different games. To switch
modes you restart the server with a different `DINOZ_MODE`.

---

## Architecture

```mermaid
flowchart TD
  subgraph Browser["Browser (dumb client)"]
    Main["main.ts"]
    Sock["net/GameSocketClient.ts"]
    Rend["render/Renderer.ts (interpolates)"]
    Insp["ui/Inspector.ts (LLM trace)"]
    Input["input/InputHandler.ts"]
    State["state/GameState.ts"]
  end

  subgraph Server["Server (authoritative)"]
    Boot["index.ts — reads DINOZ_MODE"]
    Ws["ws/wsServer.ts"]
    Seat["ws/seating.ts (pure seat rule)"]
    Proto["ws/protocol.ts (validate)"]
    SM["session/SessionManager.ts"]
    GS["session/GameSession.ts (tick loop, relay)"]
    Eng["core/GameEngine.ts (pure)"]
    Spawn["core/ObstacleSpawner.ts"]
    Phys["core/Physics.ts"]
    Coll["core/Collision.ts"]
    Rng["core/rng.ts (seeded)"]
    Cfg["core/Config.ts"]
  end

  subgraph Protocol["@dinoz/protocol (public API)"]
    Act["actions.ts"]
    Snap["snapshot.ts"]
    Env["envelope.ts"]
  end

  subgraph Agents["Agents (own the decision only)"]
    SDK["sdk: Policy · AgentPlayer · AgentClient"]
    Llm["llm: LlmAgent · GroqPolicy"]
    Heur["heuristic"]
    Rl["rl (stub)"]
  end

  Main --> Input & Sock & Rend & Insp
  Sock -->|"ws /ws: hello, action(+meta)"| Ws
  Ws --> Seat & Proto
  Proto --> SM --> GS --> Eng
  Eng --> Spawn & Phys & Coll & Rng & Cfg
  GS -->|"welcome, snapshot, gameover, peerAction"| Sock
  Llm -->|"ws /ws (role: agent)"| Ws
  GS -->|"peerAction relay (opaque meta)"| Sock
  Protocol -. types .- Browser & Server & Agents
```

**Data flow (one tick):** the session applies the pending action → `engine.tick()`
→ immutable `Snapshot` → broadcast to all connections. The tick loop **never**
awaits the network, an agent, or rendering.

**Ownership:** Server owns simulation. Client owns presentation. Agent owns
decision-making. No responsibility lives in more than one layer.

---

## The wire protocol (`@dinoz/protocol`)

The protocol is the stable public API; a future Python/Rust agent re-implements
these JSON shapes and needs zero engine changes.

**Client → server**
```jsonc
// hello (on connect)
{ "type": "hello", "role": "human" | "agent", "spectator"?: true }

// action (drivers only; meta is opaque, optional, relayed verbatim)
{ "type": "action",
  "action": { "action": "JumpShort" | "JumpLong" | "Idle", "clientTimestamp"?: 0 },
  "meta"?: { /* actor-authored, e.g. an LLM trace */ } }
```

**Server → client/agent**
```jsonc
{ "type": "welcome", "sessionId": "game", "tickRateHz": 10,
  "mode": "human" | "llm", "seat": "driver" | "spectator" }

{ "type": "snapshot", "snapshot": {
    "tick": 42, "player": { "y": 0 },
    "obstacles": [{ "id": 7, "x": 9, "type": "cactus" }],
    "score": 3, "gameOver": false } }

{ "type": "gameover", "snapshot": { /* … */ } }

// relay of the driver's action + opaque meta to spectators; server never reads meta
{ "type": "peerAction", "action": { "action": "JumpLong" }, "meta": { /* … */ } }

{ "type": "error", "message": "…" }
```

Snapshots are immutable and leak no internal engine fields (spawn timers,
`scored` flags, RNG state).

---

## Game rules (locked)

Grid-based, integer coordinates, no floating point, no interpolation in the
engine (the client interpolates for smooth rendering only).

- Dino occupies 1×1 at fixed `x = 4`; `y ∈ {0 = ground, 1 = airborne}`.
- Obstacles (ground cacti, sometimes a 2-wide group) move left 1 unit per tick.
- **Jump (committed duration):** `JumpShort` = airborne `shortJumpTicks`;
  `JumpLong` = airborne `longJumpTicks`. While airborne, input is ignored except
  a one-time short→long extend ("hold to float"). Groups are never wider than a
  jump can clear.
- **Jumps are edge-triggered at the session:** each action is applied **once**,
  then the session rests at `Idle`. So a held key or a repeated agent action
  can't make the player hover — yet every deliberate jump fires. This is what
  makes the game robust for a latency-limited agent that never sends `Idle`
  between obstacles.
- **Score:** +1 when an obstacle fully passes the player (`x < 4`), once each.
- **Game over:** an obstacle cell at `x = 4` while `y` matches.
- **Difficulty ramp:** obstacles stay ground-only, but their **density** rises
  with the score — the spawn-gap window shrinks toward a `minGapFloor` (proven to
  keep the game clearable). Obstacle *speed* stays 1 cell/tick, so the integer
  grid, collision, and an agent's per-tick reaction budget are all untouched. The
  ramp is a pure function of the score (`spawnGapRange`), so it stays deterministic.

Tick order (deterministic, tested): resolve jump → spawn → move → collide →
score → cull off-screen → advance tick.

---

## The LLM agent — a slow planner over a fast executor

The LLM is an **independent process** (`agents/llm`) that connects over the same
WebSocket as the browser, with `role: "agent"`. A model call (~150 ms) is slower
than a tick, so a *reactive* one-action-per-tick loop would always be racing the
clock. Instead the model **plans ahead**:

- The game is deterministic and the whole obstacle field is visible, so an
  obstacle at distance `d` arrives at exactly `tick_now + d`. The model returns a
  **timed plan** — a *series* of `{atTick, action}` jumps, one per visible
  obstacle — not a single action.
- A local **executor** (`Schedule` + `decideExecutorAction`) fires that plan
  tick-by-tick with no model in the hot path, so control latency is **zero**,
  decoupled from inference. spawnX=22, playerX=4 ⇒ ~18 ticks of lookahead; the
  agent re-plans only when a *new obstacle spawns* (~1 call per obstacle) and
  schedules each jump ~16 ticks ahead, so timing is exact regardless of latency.
- A `survive`-equivalent **safety-governor** (jump when a cactus is one cell away)
  covers any late/absent plan; the HUD reports honest plan-coverage %.

Because planning absorbs latency, **`llm` mode runs at the full human rate
(10 Hz)** by default — the AI keeps up at human speed, it isn't given a slower
game. The agent attaches a typed `LlmDecisionMeta` (plan, timing, tokens,
confidence) which the server relays verbatim; the browser renders it as a live
plan timeline + performance HUD.

### Structured request (Groq chat completions, JSON mode)

`agents/llm/src/GroqPolicy.ts` builds a structured input **series** and asks for a
strict-JSON plan (`response_format: {type:'json_object'}`), so the model does
timing decisions, not free-text:

```jsonc
{
  "model": "llama-3.1-8b-instant",       // or set GROQ_MODEL
  "temperature": 0,
  "max_tokens": 512,
  "response_format": { "type": "json_object" },
  "messages": [
    { "role": "system", "content": "You are the PLANNER for a Chrome-Dino-style runner … output a PLAN: one jump per cactus you intend to clear, each bound to the tick it fires … Respond with STRICT JSON ONLY: {\"plan\":[{\"forObstacleId\":<int>,\"action\":\"JumpShort\"|\"JumpLong\",\"atTick\":<int>}],\"reason\":\"…\",\"confidence\":<0..1>,\"risk\":\"low\"|\"med\"|\"high\"}" },
    { "role": "user", "content": "{\"currentTick\":318,\"player\":{\"y\":1,\"grounded\":false},\"jump\":{\"shortTicks\":6,\"longTicks\":9},\"obstacles\":[{\"id\":25,\"distance\":8,\"arrivesAtTick\":326,\"width\":2},{\"id\":26,\"distance\":9,\"arrivesAtTick\":327,\"width\":1}],\"score\":24,\"difficultyTier\":4}" }
  ]
}
```

### Structured response (validated + clamped)

```jsonc
{
  "plan": [
    { "forObstacleId": 25, "action": "JumpLong", "atTick": 323 },
    { "forObstacleId": 26, "action": "JumpLong", "atTick": 324 }
  ],
  "reason": "Clear all cacti with planned jumps.",
  "confidence": 1,
  "risk": "low"
}
```

`parsePlanResponse` validates every entry, drops jumps for unknown/passed
obstacles, and **clamps each `atTick` into the feasible window** for its jump —
so a hallucinated tick can never break timing. A malformed reply degrades to an
empty plan (the safety-governor covers), with a single-word regex kept as a
secondary fallback. Groq's `usage` tokens and the wall latency are captured into
the trace. Set `DINOZ_DEBUG=1` to log full request/response payloads
(authorization headers are never logged).

---

## Metrics

Measured locally; reproduce with `npm test`, `npm run bench`, and (for real
model numbers) `BENCH_GROQ=1 npm run bench`.

**The benchmark harness** (`agents/bench`) drives the real engine headlessly with
the *same* executor the live agent uses, and reports survival + planner efficiency:

```
npm run bench          # deterministic mock planner (CI-safe, no network)
BENCH_GROQ=1 npm run bench   # the real model, real-time (needs GROQ_API_KEY)
```

It prints per-game rows and a summary — survival rate, mean/median/max score,
**model calls per obstacle** (~1 for a plan-ahead agent), **plan coverage %**,
mean **jump lead** (ticks scheduled ahead of arrival), and latency p50/p90 — and
writes a JSON report under `agents/bench/reports/`.

**Measured** (12 seeds × 4000 ticks; live row from `llama-3.1-8b-instant`):

| policy | survival | mean score | calls/obstacle | plan coverage | jump lead | decision latency p50 | tokens/plan |
|--------|:--------:|:----------:|:--------------:|:-------------:|:---------:|:--------------------:|:-----------:|
| mock planner (deterministic) | 100% | 523 | 0.80 | 55% | 1.0 t | 200 ms (simulated) | — |
| heuristic (reactive baseline) | 100% | 523 | — | — | — | — | — |
| **live LLM** (real-time) | **cleared 1000+ obstacles, level 200+** | — | ~1 | ~60% | ~7 t | **~280 ms** | ~575 |

The live LLM runs at the **full 10 Hz human tick** — same speed as a human, not a
slowed game — and stays alive essentially indefinitely: planning ahead makes ~1
model call per obstacle and the safety-governor covers the rest.

**Plan-ahead beats the reactive loop (unit-tested):** the executor + a scripted
plan survive the full-speed (10 Hz) *ramped* game across seeds **and** up to
3 ticks of planner latency (`agents/bench/src/simulate.test.ts`). The
safety-governor alone (no plan ever lands) also survives — it matches the
reference `survive` policy, so it's a provably complete fallback.

**Difficulty / playability**

- Human session: **10 Hz**; `shortJumpTicks = 6`, `longJumpTicks = 9` — a jump
  gives a generous multi-tick window (no frame-perfect input for humans or agents).
- The heuristic reference agent survives long ramped runs across seeds; a
  do-nothing player reliably dies — obstacles are lethal, the game is fair by
  construction. Live, `llama-3.1-8b-instant` clears **hundreds of obstacles**
  (scores in the 100s–1000s) at full speed with ~1 call/obstacle.

**Determinism:** identical seed + identical action sequence produce byte-identical
snapshot sequences (unit-tested), including under the difficulty ramp.

**Tests:** 60 across the workspaces (protocol contracts, engine determinism/jumps/
collision/scoring/**ramp**, session edge-triggering + relay, seating, agent
survival, **LLM plan parsing/clamping**, **executor timing + full-speed survival**).

---

## Layout

```
protocol/            @dinoz/protocol — the public JSON contract (types + guards)
server/
  src/core/          pure deterministic engine (no I/O, no timers, no network)
  src/session/       tick loop, canonical session, action relay, lifecycle
  src/ws/            transport: validation, seating rule, connection → seat
  src/index.ts       composition root; reads DINOZ_MODE
client/
  src/{net,render,input,state,ui}   dumb client: sprite renderer, HUD, plan timeline
agents/
  sdk/               Policy · AgentPlayer (replay-until-new) · AgentClient
  heuristic/         reference obstacle-avoider (proves playability headlessly)
  llm/               LlmAgent (planner+executor) · GroqPolicy (structured plan) · Schedule
  bench/             headless benchmark harness over the real engine (stats + report)
  rl/                stub for a future training harness (no engine changes needed)
```

## Environment

`.env` (auto-loaded by `scripts/start.sh`):

```bash
GROQ_API_KEY=…                       # required for DINOZ_MODE=llm and BENCH_GROQ=1
GROQ_MODEL=llama-3.1-8b-instant      # any Groq chat model
```

Runtime knobs: `DINOZ_MODE=human|llm`, `DINOZ_LLM_TICK_HZ` (defaults to the human
rate — planning absorbs latency, so LLM mode is full-speed), `PORT` (default
3100), `DINOZ_DEBUG=1` (verbose request/response logs). Bench knobs:
`BENCH_POLICY=mock|heuristic|groq`, `BENCH_GAMES`, `BENCH_MAXTICKS`, `BENCH_GROQ=1`.

The classic Chrome t-rex sprite sheet under `client/public/assets/trex/` is
BSD-licensed (from [wayou/t-rex-runner](https://github.com/wayou/t-rex-runner));
see that folder's `LICENSE.md`. The engine and agents don't depend on it — the
renderer falls back to procedural drawing if the sheet is absent.
