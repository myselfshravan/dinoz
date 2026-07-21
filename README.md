# Dinoz Game Architecture

This repository is a monorepo for the deterministic, server-authoritative Dinoz endless runner. It includes a shared protocol, server implementation, client runner, and agent packages.

## Architecture

```mermaid
flowchart TD
  subgraph Workspace
    Protocol["@dinoz/protocol"]
    Server["@dinoz/server"]
    Client["client"]
    Agents["agents/*"]
  end

  subgraph ProtocolPkg
    Actions["Action, ActionType"]
    Snapshot["Snapshot, ObstacleSnapshot, ObstacleType"]
    Envelope["HelloMessage, ActionMessage, WelcomeMessage, SnapshotMessage, GameOverMessage, ErrorMessage"]
  end

  subgraph ServerPkg
    HTTP["HTTP Server"]
    WS["WebSocketServer"]
    SessionManager["SessionManager"]
    GameSession["GameSession"]
    GameEngine["GameEngine"]
    ObstacleSpawner["ObstacleSpawner"]
    Physics["Physics"]
    Collision["Collision"]
    RNG["Rng"]
    Config["DEFAULT_CONFIG"]
    ParseProtocol["parseClientMessage"]
  end

  Client -->|WebSocket /ws| HTTP
  HTTP -->|upgrade| WS
  WS -->|hello/action| ParseProtocol
  ParseProtocol -->|valid| SessionManager
  SessionManager --> GameSession
  GameSession -->|attach/detach| WS
  GameSession -->|onInput, step| GameEngine
  GameEngine --> ObstacleSpawner
  GameEngine --> Physics
  GameEngine --> Collision
  GameEngine --> RNG
  GameEngine --> Config
  GameEngine -->|snapshot| Protocol
  Client -->|uses| Protocol
  Agents -->|uses| Protocol

  subgraph Messages
    CHello["client: hello"]
    CAction["client: action"]
    SWelcome["server: welcome"]
    SSnapshot["server: snapshot"]
    SGameOver["server: gameover"]
    SError["server: error"]
  end

  WS --> CHello
  WS --> CAction
  WS --> SWelcome
  WS --> SSnapshot
  WS --> SGameOver
  WS --> SError
```

## Components

- `protocol`
  - Pure types and wire envelopes.
  - Shared API surface for browser client, server, and agents.
  - No runtime dependencies outside TypeScript.

- `server`
  - `src/index.ts`
    - Starts an HTTP server and upgrades `/ws` requests to a WebSocket.
  - `src/ws/wsServer.ts`
    - Accepts WebSocket connections.
    - Requires a `hello` handshake before accepting `action` messages.
    - Forwards validated actions into session state.
  - `src/ws/protocol.ts`
    - Parses and validates inbound WebSocket JSON frames.
  - `src/session/SessionManager.ts`
    - Creates and looks up `GameSession` instances by session ID.
  - `src/session/GameSession.ts`
    - Manages attached connections.
    - Drives a fixed-rate tick loop.
    - Replays the latest action every tick.
    - Broadcasts snapshots and game-over events.
  - `src/core/GameEngine.ts`
    - Deterministic simulation core.
    - Owns world state and advances the game one tick at a time.
  - `src/core/ObstacleSpawner.ts`
    - Generates obstacles using seeded RNG.
  - `src/core/Physics.ts`
    - Resolves jump state and obstacle motion.
  - `src/core/Collision.ts`
    - Detects collisions between the player and obstacles.
  - `src/core/rng.ts`
    - Seeded deterministic random number generator.
  - `src/core/Config.ts`
    - Central tuning parameters for game behavior.
 
## GameEngine
- `src/core/GameEngine.ts` is the pure deterministic game loop.
- `onInput(action)` stages the latest action for the next tick.
- `tick()` advances exactly one simulation tick:
  1. apply jump state to the player,
  2. spawn obstacles deterministically via seeded RNG,
  3. move obstacles left,
  4. check collisions,
  5. score passed obstacles,
  6. increment the tick counter.
- `getSnapshot()` returns an immutable projection of world state:
  - tick, player position, obstacles, score, gameOver.
- `reset(seed)` reinitializes the engine deterministically for replay/training.
- The engine is intentionally unaware of WebSockets, timers, rendering, or actor identity.

## WebSocket API

### Client ➜ Server

- `hello`
  - `type: "hello"`
  - `role?: "human" | "agent"`
  - `sessionId?: string`
- `action`
  - `type: "action"`
  - `action: { action: "JumpShort" | "JumpLong" | "Idle" }`

### Server ➜ Client

- `welcome`
  - `type: "welcome"`
  - `sessionId: string`
  - `tickRateHz: number`
- `snapshot`
  - `type: "snapshot"`
  - `snapshot: Snapshot`
- `gameover`
  - `type: "gameover"`
  - `snapshot: Snapshot`
- `error`
  - `type: "error"`
  - `message: string`

## Notes

- The server is authoritative: the engine owns all simulation state and only emits immutable snapshots.
- The protocol intentionally hides engine implementation details from consumers.
- The shared protocol package enables browser clients, heuristics, and RL/LLM agents to interoperate with the same message contracts.