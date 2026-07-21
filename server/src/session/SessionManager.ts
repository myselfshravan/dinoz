/** Owns session lookup/creation; transport code never reaches into an engine. */

import { GameSession } from './GameSession.ts';

export class SessionManager {
  private readonly sessions = new Map<string, GameSession>();
  private nextSessionId = 1;

  getOrCreate(requestedId?: string): GameSession {
    if (requestedId !== undefined) {
      const existing = this.sessions.get(requestedId);
      if (existing !== undefined) return existing;
    }
    const id = requestedId && requestedId.length > 0 ? requestedId : `session-${this.nextSessionId++}`;
    // Don't tick until a driver joins — a lone spectator shouldn't run an idle
    // game to death. `attach()` starts a fresh game for the first driver.
    const session = new GameSession(id, { autoStart: false });
    this.sessions.set(id, session);
    return session;
  }

  get(id: string): GameSession | undefined {
    return this.sessions.get(id);
  }

  stopAll(): void {
    for (const session of this.sessions.values()) session.stop();
  }
}
