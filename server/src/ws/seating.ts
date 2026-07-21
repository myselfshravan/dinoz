import type { GameMode, Seat } from '@dinoz/protocol';

/**
 * Decide a connection's seat purely from the server's fixed mode and the
 * connection's declared role. Because this is a pure function — no runtime
 * negotiation, no ordering — a driver and a spectator can never disagree about
 * who is playing. This is what removed the session races.
 *
 *   human mode → role 'human' drives; anything else spectates.
 *   llm   mode → role 'agent' drives; browsers spectate.
 *
 * The client's `spectator` flag can only DEMOTE a would-be driver; it can never
 * claim the driver seat.
 */
export function seatFor(mode: GameMode, role: 'human' | 'agent', spectatorFlag: boolean): Seat {
  const roleMatchesMode = (mode === 'llm' && role === 'agent') || (mode === 'human' && role === 'human');
  return roleMatchesMode && !spectatorFlag ? 'driver' : 'spectator';
}
