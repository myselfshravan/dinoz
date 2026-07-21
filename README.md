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

A proper demo of Dinoz — human play, the LLM spectator mode, and the model
inspector showing live prompt/response:

<p align="center">
  <iframe width="560" height="315"
    src="https://www.youtube.com/embed/ctT2hxYgH44"
    title="Dinoz demo"
    frameborder="0"
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    referrerpolicy="strict-origin-when-cross-origin"
    allowfullscreen>
  </iframe>
</p>

> GitHub strips raw `<iframe>` tags from rendered Markdown. If the player above
> is blank, watch it directly on YouTube: https://youtu.be/ctT2hxYgH44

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

Tick order (deterministic, tested): resolve jump → spawn → move → collide →
score → cull off-screen → advance tick.

---

## The LLM agent

The LLM is an **independent process** (`agents/llm`) that connects over the same
WebSocket as the browser, with `role: "agent"`. It is latency-safe: a slow model
never stalls the simulation — the server keeps applying the last action until a
new one arrives (latency becomes a difficulty parameter). Because model calls
take longer than a human-speed tick, the `llm` mode runs the session slower
(`DINOZ_LLM_TICK_HZ`, default 5) so the model has time to react.

The agent attaches its full prompt/response as opaque `meta`; the server relays
it to the spectating browser, which renders it in the **Model inspector** panel.

### Exact request payload (Groq chat completions)

`agents/llm/src/GroqPolicy.ts` pre-computes `nearestDistance` and `groupAhead`
so the model does simple rule-following rather than error-prone geometry:

```jsonc
{
  "model": "llama-3.3-70b-versatile",   // or set GROQ_MODEL, e.g. llama-3.1-8b-instant
  "temperature": 0,
  "max_tokens": 512,
  // reasoning_effort: "low" is added ONLY for reasoning models (gpt-oss*),
  // which otherwise spend the whole token budget on hidden reasoning and return
  // an empty `content`. Plain llama models reject the field, so it is omitted.
  "messages": [
    {
      "role": "system",
      "content": "You are the controller for a Chrome-Dino-style runner. Decide ONE action per turn. The player stays at x=4. Cacti move toward it: their distance shrinks by 1 each turn. The input gives you `nearestDistance` = cells between the player and the closest cactus (so nearestDistance=1 means it hits NEXT turn). `groupAhead` is true if that cactus is 2 wide. RULES — follow exactly: - If nearestDistance is between 1 and 8 (inclusive): reply \"JumpLong\".   (\"JumpLong\" floats long enough to safely clear the cactus from this range,    even accounting for your own reaction delay.) - Otherwise (nearestDistance is null, or 9+): reply \"Idle\". Jump EARLY rather than late — a late jump loses instantly. Reply with EXACTLY one word and nothing else: Idle, JumpShort, or JumpLong."
    },
    {
      "role": "user",
      "content": "{\"playerY\":0,\"nearestDistance\":5,\"groupAhead\":false,\"obstacleXs\":[9],\"score\":3}"
    }
  ]
}
```

### Exact response payload

```jsonc
{
  "id": "chatcmpl-54c5a151-5dbd-4444-ae21-c297db22a5a6",
  "object": "chat.completion",
  "created": 1784631913,
  "model": "llama-3.3-70b-versatile",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "JumpLong" },
      "logprobs": null,
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "queue_time": 0.170752034,
    "prompt_tokens": 252,
    "prompt_time": 0.034500332,
    "completion_tokens": 3,
    "completion_time": 0.015016329,
    "total_tokens": 255,
    "total_time": 0.049516661
  },
  "system_fingerprint": "fp_45180df409",
  "x_groq": { "id": "req_01ky25kv19fxhr4x6m781w0zdg", "seed": 1045218526 }
}
```

The action is extracted with a strict `\b(Idle|JumpShort|JumpLong)\b` match
(falling back to the `reasoning` field for reasoning models), defaulting to
`Idle` if nothing valid is found — so a malformed reply is safe, never a crash.

### Data flow: input → LLM → action

```
snapshot (server)
  → buildUserPrompt: {"playerY":0,"nearestDistance":5,"groupAhead":false,"obstacleXs":[9],"score":3}
    → Groq chat.completions (system + user above)
      → "JumpLong"                     (raw model content)
        → action {action:"JumpLong"}   + opaque meta {model, latencyMs, userPrompt, rawResponse, systemPrompt, tick}
          → server applies action, relays meta as peerAction
            → browser inspector renders prompt, raw reply, latency, action
```

Set `DINOZ_DEBUG=1` to log the full request and response payloads for every
decision (authorization headers are never logged).

---

## Metrics

Measured locally; reproduce with `npm test` and the agent run in `scripts/`.

**LLM decision latency** — `llama-3.1-8b-instant`, 98 consecutive decisions:

| min | median | p90 | max | mean |
|----:|-------:|----:|----:|-----:|
| 116 ms | 139 ms | 199 ms | 337 ms | 153 ms |

At the human tick rate (10 Hz = 100 ms/tick) that is roughly one decision per
tick; the `llm` session runs at 5 Hz by default to give the model comfortable
headroom.

**Difficulty / playability**

- Human session: **10 Hz**, obstacles move 10 cells/s; `shortJumpTicks = 6`,
  `longJumpTicks = 9` — a jump gives a generous multi-tick timing window (no
  frame-perfect input needed, for humans or agents).
- Heuristic policy (reference agent) survives a full **2000-tick** run on
  **10/10** seeds; a do-nothing player reliably dies — confirming obstacles are
  lethal and the game is fair by construction.

**Determinism:** identical seed + identical action sequence produce byte-identical
snapshot sequences (unit-tested).

**Tests:** 36 across the workspaces (protocol, engine determinism/jumps/
collision/scoring, session edge-triggering + relay, seating rule, agent survival,
LLM parsing).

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
  src/{net,render,input,state,ui}   dumb client: transport + presentation only
agents/
  sdk/               Policy · AgentPlayer (replay-until-new) · AgentClient
  heuristic/         reference obstacle-avoider (proves playability headlessly)
  llm/               LlmAgent + GroqPolicy (prompt/response trace as opaque meta)
  rl/                stub for a future training harness (no engine changes needed)
```

## Environment

`.env` (auto-loaded by `scripts/start.sh`):

```bash
GROQ_API_KEY=…                       # required only for DINOZ_MODE=llm
GROQ_MODEL=llama-3.1-8b-instant      # any Groq chat model
```

Runtime knobs: `DINOZ_MODE=human|llm`, `DINOZ_LLM_TICK_HZ` (default 5),
`PORT` (default 3100), `DINOZ_DEBUG=1` (verbose request/response logs).
