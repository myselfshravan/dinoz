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
}

/** A wrapped player action. */
export interface ActionMessage {
  readonly type: 'action';
  readonly action: Action;
}

/** Anything a client (browser or agent) may send to the server. */
export type ClientMessage = HelloMessage | ActionMessage;

// ---- server → client/agent -------------------------------------------------

/** Sent in response to `hello`; confirms the seat and assigned session. */
export interface WelcomeMessage {
  readonly type: 'welcome';
  readonly sessionId: string;
  readonly tickRateHz: number;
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

export interface ErrorMessage {
  readonly type: 'error';
  readonly message: string;
}

/** Anything the server may send to a client or agent. */
export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | GameOverMessage
  | ErrorMessage;
