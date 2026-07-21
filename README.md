# Dinoz Game Architecture

Dinoz is a deterministic, server-authoritative endless runner built as a TypeScript monorepo. The architecture is designed for a shared protocol across browser clients, agents, and the server so that humans, heuristics, RL, and LLMs can all participate in the same game session.

## Architecture

```mermaid
flowchart TD
  subgraph Browser
    ClientMain["client/src/main.ts"]
    GameSocketClient["client/src/net/GameSocketClient.ts"]
    Renderer["client/src/render/Renderer.ts"]
    Inspector["client/src/ui/Inspector.ts"]
    InputHandler["client/src/input/InputHandler.ts"]
    GameState["client/src/state/GameState.ts"]
  end

  subgraph Server
    HTTP["server/src/index.ts"]
    WsServer["server/src/ws/wsServer.ts"]
    WsProtocol["server/src/ws/protocol.ts"]
    SessionManager["server/src/session/SessionManager.ts"]
    GameSession["server/src/session/GameSession.ts"]
    GameEngine["server/src/core/GameEngine.ts"]
    ObstacleSpawner["server/src/core/ObstacleSpawner.ts"]
    Physics["server/src/core/Physics.ts"]
    Collision["server/src/core/Collision.ts"]
    Rng["server/src/core/rng.ts"]
    Config["server/src/core/Config.ts"]
  end

  subgraph Protocol
    Actions["protocol/src/actions.ts"]
    Snapshot["protocol/src/snapshot.ts"]
    Envelope["protocol/src/envelope.ts"]
  end

  subgraph Agent
    LlmAgent["agents/llm/src/LlmAgent.ts"]
    GroqPolicy["agents/llm/src/GroqPolicy.ts"]
  end

  ClientMain --> InputHandler
  ClientMain --> GameSocketClient
  ClientMain --> Renderer
  ClientMain --> Inspector
  GameSocketClient -->|ws /ws| HTTP
  HTTP -->|upgrade| WsServer
  WsServer --> WsProtocol
  WsProtocol --> SessionManager
  SessionManager --> GameSession
  GameSession --> GameEngine
  GameEngine --> ObstacleSpawner
  GameEngine --> Physics
  GameEngine --> Collision
  GameEngine --> Rng
  GameEngine --> Config
  GameSession -->|broadcast| GameSocketClient
  GameSocketClient -->|welcome, snapshot, gameover, peerAction| ClientMain
  ClientMain -->|human input| GameSocketClient
  LlmAgent -->|ws /ws| HTTP
  LlmAgent -->|snapshot| GameSession
  LlmAgent -->|action+meta| GameSession
  GameSession -->|peerAction relay| GameSocketClient
  Protocol -->|types| Browser
  Protocol -->|types| Server
  Protocol -->|types| Agent
```

## High-level contract

### Shared protocol
The shared protocol package defines the only public JSON contract between clients/agents and the server:

- `Action`
- `Snapshot`
- `ObstacleSnapshot`
- `HelloMessage`
- `ActionMessage`
- `WelcomeMessage`
- `SnapshotMessage`
- `GameOverMessage`
- `PeerActionMessage`
- `ErrorMessage`

All wire shapes are defined in `protocol/src/envelope.ts` and validated by `server/src/ws/protocol.ts`.

### Server role
The server is authoritative:
- It owns the game state and simulation.
- It accepts only validated messages.
- It emits immutable snapshots.
- It never trusts client clocks or client-side physics.
- It relays observer metadata verbatim but never inspects it.

### Client role
The browser client:
- connects via WebSocket to `/ws`
- sends `hello` on open
- may send `action` when in human mode
- receives `welcome`, `snapshot`, `gameover`, and `peerAction`
- updates rendering from authoritative snapshots
- displays `peerAction.meta` only for spectating behavior

### LLM agent role
The LLM agent is an independent external participant:
- connects as `role: "agent"`
- receives authoritative snapshots and game-over updates
- decides asynchronously using the latest snapshot
- sends `action` messages containing an opaque `meta` trace
- does not block the server loop when thinking
- is compatible with both shared session gameplay and spectator visualization

## Session contract

### `hello`
Client/agent → server
- `type: "hello"`
- `role?: "human" | "agent"`
- `sessionId?: string`
- `spectator?: boolean`

Notes:
- `sessionId` lets multiple participants join the same shared session.
- `spectator: true` means this connection does not drive the seat.
- The server accepts one or more spectators and one or more non-spectator drivers, but only non-spectator actions are applied.

### `action`
Client/agent → server
- `type: "action"`
- `action: { action: "JumpShort" | "JumpLong" | "Idle"; clientTimestamp?: number }`
- `meta?: unknown`

Notes:
- `meta` is opaque actor-authored context.
- The server forwards `meta` in `peerAction` messages to peers.
- `meta` does not affect simulation state.

### `welcome`
Server → client
- `type: "welcome"`
- `sessionId: string`
- `tickRateHz: number`

### `snapshot`
Server → client/agent
- `type: "snapshot"`
- `snapshot: Snapshot`

### `gameover`
Server → client/agent
- `type: "gameover"`
- `snapshot: Snapshot`

### `peerAction`
Server → spectators
- `type: "peerAction"`
- `action: Action`
- `meta?: unknown`

Notes:
- Used to relay the driving actor's action to observers.
- The server never inspects or modifies `meta`.
- This supports LLM transparency and replayable spectator UI.

### `error`
Server → client/agent
- `type: "error"`
- `message: string`

## GameEngine contract

`server/src/core/GameEngine.ts` is the pure deterministic core:
- `onInput(action)` stages the next action.
- `tick()` advances exactly one tick.
- `getSnapshot()` returns an immutable view of world state.
- `reset(seed)` reinitializes the engine deterministically.

Tick order:
1. resolve jump state
2. spawn obstacles
3. move obstacles
4. detect collisions
5. count passed obstacles for score
6. increment tick

This makes identical seed + identical action sequence produce identical snapshot sequences.

## Session roles

- Human driver
  - sends actions directly from browser input
  - generally uses `spectator: false`
- LLM agent
  - receives snapshots
  - decides asynchronously
  - sends actions with opaque trace metadata
- Spectator
  - sets `spectator: true`
  - receives snapshots and `peerAction` relays only
  - cannot drive the game state

## Notes

- `protocol` is intentionally minimal and shared across all packages.
- `server` is intentionally transport-agnostic at its core; all networking is isolated in `server/src/ws`.
- `peerAction.meta` enables explainability without polluting game state.
- The engine, session, and transport are separated to support deterministic testing, replay, and agent training.