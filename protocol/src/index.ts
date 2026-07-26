/**
 * @dinoz/protocol — the public API of the game.
 *
 * Pure types and minimal runtime guards. No engine, no I/O, no dependencies.
 * Consumed by the server, the browser client, and every agent. A future
 * remote agent written in another language re-implements these JSON shapes
 * from the documentation; nothing here is JS-specific.
 */

export * from './actions.ts';
export * from './snapshot.ts';
export * from './envelope.ts';
export * from './plan.ts';
export * from './difficulty.ts';
