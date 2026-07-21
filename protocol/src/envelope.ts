/**
 * Wire envelopes — the framing around Actions/Snapshots on the socket.
 *
 * Kept deliberately small and stable. Every message has a `type` discriminator
 * so a peer can dispatch without guessing. Future messages (auth, acks, errors)
 * extend these unions without breaking existing ones.
 */

import type { Action } from './actions.ts';
import type { Snapshot } from './snapshot.ts';

// ---- client → server -------------------------------------------------------

/** Sent on connect to identify / request a seat in a session. */
export interface HelloMessage {
  readonly type: 'hello';
  readonly role?: 'human' | 'agent';
  readonly sessionId?: string;
  /**
   * If true, this connection only observes — it never drives the seat. A human
   * browser sets this while watching an agent play. Purely informational to the
   * server (it simply won't apply a spectator's actions).
   */
  readonly spectator?: boolean;
}

/**
 * A wrapped player action.
 *
 * `meta` is OPAQUE, OPTIONAL, actor-authored context (e.g. an LLM's prompt and
 * response) that the server relays verbatim to other peers so a spectator can
 * visualize it. The server and the engine NEVER read or interpret `meta` — it
 * carries no game state and does not affect the simulation. This is what keeps
 * the server and client agnostic of any particular actor (LLM or otherwise).
 */
export interface ActionMessage {
  readonly type: 'action';
  readonly action: Action;
  readonly meta?: unknown;
}

/** Anything a client (browser or agent) may send to the server. */
export type ClientMessage = HelloMessage | ActionMessage;

// ---- server → client/agent -------------------------------------------------

/** Which actor the SERVER is configured to let drive the game (fixed at boot). */
export type GameMode = 'human' | 'llm';

/** The seat this specific connection was granted by the server. */
export type Seat = 'driver' | 'spectator';

/** Sent in response to `hello`; confirms the session, mode, and assigned seat. */
export interface WelcomeMessage {
  readonly type: 'welcome';
  readonly sessionId: string;
  readonly tickRateHz: number;
  /** The server's fixed mode — decides who is allowed to drive. */
  readonly mode: GameMode;
  /** This connection's seat: 'driver' sends actions, 'spectator' only observes. */
  readonly seat: Seat;
}

/** A wrapped world snapshot for one tick. */
export interface SnapshotMessage {
  readonly type: 'snapshot';
  readonly snapshot: Snapshot;
}

/** Terminal/game-over or protocol-level error. */
export interface GameOverMessage {
  readonly type: 'gameover';
  readonly snapshot: Snapshot;
}

/**
 * Relay of another peer's action to spectators in the same session. Carries the
 * opaque `meta` the acting peer supplied. The server forwards this without ever
 * inspecting `meta`; only a peer that understands it (the browser's inspector)
 * makes sense of it.
 */
export interface PeerActionMessage {
  readonly type: 'peerAction';
  readonly action: Action;
  readonly meta?: unknown;
}

export interface ErrorMessage {
  readonly type: 'error';
  readonly message: string;
}

/** Anything the server may send to a client or agent. */
export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | GameOverMessage
  | PeerActionMessage
  | ErrorMessage;
