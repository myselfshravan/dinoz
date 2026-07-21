/** Owns session lookup/creation; transport code never reaches into an engine. */

import type { Config } from '../core/Config.ts';
import { GameSession } from './GameSession.ts';

/** Resolves the difficulty Config for a session id (composition-root policy). */
export type ConfigResolver = (sessionId: string) => Config | undefined;

export class SessionManager {
  private readonly sessions = new Map<string, GameSession>();
  private nextSessionId = 1;

  /**
   * `configFor` lets the composition root vary difficulty per session (e.g. a
   * slower tick for a session a high-latency actor plays). The manager stays
   * agnostic of WHY a session differs — it only applies the resolved Config.
   */
  constructor(private readonly configFor: ConfigResolver = () => undefined) {}

  getOrCreate(requestedId?: string): GameSession {
    if (requestedId !== undefined) {
      const existing = this.sessions.get(requestedId);
      if (existing !== undefined) return existing;
    }
    const id = requestedId && requestedId.length > 0 ? requestedId : `session-${this.nextSessionId++}`;
    // Don't tick until a driver joins — a lone spectator shouldn't run an idle
    // game to death — but DO let attach() manage the lifecycle so the first
    // driver starts a fresh game.
    const config = this.configFor(id);
    const session = new GameSession(id, {
      autoStart: false,
      manageLifecycle: true,
      ...(config === undefined ? {} : { config }),
    });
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
