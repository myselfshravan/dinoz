# Launch posts

Drafts for announcing Dinoz. Pick one, paste, ship.

---

## X / Twitter

I built a Chrome Dino game where **the engine never knows who's playing.**

Human, heuristic bot, LLM, RL policy — they all speak one JSON protocol over a
WebSocket. The server is the only source of truth: it simulates physics, spawns
obstacles, scores, and owns every byte of randomness. The browser is a dumb
renderer — delete it and the game still runs.

Then I pointed an LLM at it. It couldn't react per-tick (~150ms is too slow), so
I made it a **planner**: it reads the upcoming obstacle field, each with its
exact arrival tick, and emits a structured plan — one jump scheduled per
obstacle. Latency gets absorbed by lookahead. One model call per obstacle.

Result: the LLM doesn't just survive the dino — it **out-runs it at full speed.**

Deterministic core (same seed + same actions ⇒ byte-identical frames), so it's a
tiny Gym-like environment, not just a game. TypeScript, fully open source.

▶ demo + code: https://github.com/myselfshravan/dinoz

---

## LinkedIn

**What if a game engine had no idea whether a human, a bot, or an LLM was
playing it?**

That constraint is the whole point of Dinoz — an open-source Chrome-Dino runner
I built as a deterministic, server-authoritative game *environment*. A tiny Gym
over WebSocket.

The architecture is the product:

- **Server-authoritative** — the server simulates physics, spawns obstacles,
  detects collisions, scores, and generates all randomness. It is the single
  source of truth.
- **Dumb client** — the browser only renders snapshots and forwards input.
  Delete the renderer and the simulation keeps running, unchanged.
- **Deterministic core** — identical seed + identical action sequence produces a
  byte-identical sequence of frames. No wall-clock, no async, no I/O in the
  engine. That's what makes it reproducible enough to train and benchmark on.
- **Actor-agnostic** — a human, a heuristic bot, an LLM, or a future RL policy
  all emit the same `Action` and receive the same `Snapshot`. There is no
  `if (agent)` anywhere in the code.

The fun part: I wired in an LLM. It's far too slow to react every tick, so
instead of a reflex agent I made it a **planner** — it reads the incoming
obstacles (each tagged with its exact arrival tick), returns a structured JSON
plan of one jump per obstacle, and the control layer fires that plan in
tick-space. Inference latency is absorbed by lookahead, so it runs at full human
speed and **out-runs the dino** instead of merely surviving.

Built in TypeScript as an npm-workspaces monorepo (protocol / server / client /
agents), deterministic tests, no network needed to run them.

Code + demos: https://github.com/myselfshravan/dinoz
