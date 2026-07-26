import WebSocket from 'ws';

import type { LlmDecisionMeta, ServerMessage, Snapshot } from '@dinoz/protocol';

import { GroqPolicy, PLAYER_X, type PlanTrace } from './GroqPolicy.ts';
import { Schedule, decideExecutorAction } from './Schedule.ts';

/**
 * Grounded + a cactus within this distance and nothing scheduled ⇒ jump now.
 * Distance 1 (jump on the tick before arrival) matches the reference `survive`
 * policy that is unit-tested to clear the full ramp — so the safety-governor is a
 * provably complete fallback, not just a patch. (Jumping earlier, at distance 2,
 * lands the dino too soon and dies in dense stretches.)
 */
const SAFETY_DISTANCE = 1;

/**
 * Independent LLM agent — a slow planner over a fast executor.
 *
 * The model does NOT decide per tick (it is far slower than a tick). Instead it
 * returns a timed PLAN; a local `Schedule` fires that plan tick-by-tick, so model
 * latency is absorbed by lookahead instead of racing the clock (see README). The
 * agent re-plans only when a NEW obstacle appears (~once per obstacle), and a
 * local safety-governor covers any late/absent plan. Every fired action carries a
 * typed `LlmDecisionMeta` so a spectating browser can render the plan and timing.
 */
export class LlmAgent {
  private socket: WebSocket | undefined;
  private readonly policy: GroqPolicy;
  private readonly url: string;
  private readonly sessionId: string | undefined;

  private readonly schedule = new Schedule();
  /** Obstacle ids already covered by a plan (pruned to on-screen ids each tick). */
  private readonly planned = new Set<number>();
  private latest: Snapshot | undefined;
  private planning = false;
  /** Set when a fresh plan resolves; attached to the next fired action's meta. */
  private freshPlanTrace: PlanTrace | undefined;
  /** madeAtTick of the most recent plan, for referencing in fired-action meta. */
  private lastPlanTick = 0;
  /** Resolved model id, latched from the first plan (for per-tick meta). */
  private lastModel = 'llm';

  private connectAttempts = 0;
  private intentionalClose = false;
  private readonly maxConnectAttempts = 40; // ~20s of retries covers server boot

  constructor(apiKey: string, url = process.env.DINOZ_WS_URL ?? 'ws://127.0.0.1:3100/ws', sessionId = process.env.DINOZ_SESSION_ID) {
    this.policy = new GroqPolicy(apiKey);
    this.url = url;
    this.sessionId = sessionId;
    this.connect();
  }

  /** (Re)open the socket, retrying while the server is still coming up. */
  private connect(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.on('open', () => {
      this.connectAttempts = 0;
      console.log(`[dinoz/llm] connected to ${this.url} (session=${this.sessionId ?? 'auto'})`);
      this.join();
    });
    socket.on('message', (data) => this.onMessage(data.toString()));
    socket.on('error', (error) => console.error(`[dinoz/llm] socket error: ${error.message}`));
    socket.on('close', () => {
      if (this.intentionalClose) {
        console.log('[dinoz/llm] disconnected');
        return;
      }
      if (this.connectAttempts < this.maxConnectAttempts) {
        this.connectAttempts += 1;
        setTimeout(() => this.connect(), 500);
      } else {
        console.log('[dinoz/llm] could not connect (giving up)');
      }
    });
  }

  private join(): void {
    this.send({ type: 'hello', role: 'agent', ...(this.sessionId === undefined ? {} : { sessionId: this.sessionId }) });
  }

  private onMessage(data: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (message.type === 'snapshot') this.onSnapshot(message.snapshot);
    if (message.type === 'gameover') {
      console.log(`[dinoz/llm] game over — final score ${message.snapshot.score}`);
      this.intentionalClose = true;
      this.socket?.close();
    }
    if (message.type === 'error') console.error(`[dinoz/llm] server error: ${message.message}`);
  }

  /** Every tick: fire the plan for this tick (instant), then re-plan if needed. */
  private onSnapshot(snapshot: Snapshot): void {
    this.latest = snapshot;
    this.execute(snapshot);
    void this.maybeReplan();
  }

  /**
   * Fire the action scheduled to APPLY next tick. The server applies an action on
   * the tick after it arrives, so we act on `snapshot.tick + 1`. If nothing is
   * scheduled, the safety-governor jumps for an imminent obstacle; otherwise Idle.
   */
  private execute(snapshot: Snapshot): void {
    const applyTick = snapshot.tick + 1;
    this.schedule.prune(snapshot.tick);
    this.prunePlanned(snapshot);

    const { action, source, forObstacleId, leadTicks } = decideExecutorAction(snapshot, this.schedule, {
      playerX: PLAYER_X,
      safetyDistance: SAFETY_DISTANCE,
    });

    const meta: LlmDecisionMeta = {
      kind: 'llm',
      plannedAtTick: this.lastPlanTick,
      firedAtTick: applyTick,
      action,
      source,
      model: this.lastModel,
      ...(forObstacleId === undefined ? {} : { forObstacleId }),
      ...(leadTicks === undefined ? {} : { leadTicks }),
      ...this.drainFreshPlanMeta(),
    };

    this.send({ type: 'action', action: { action, clientTimestamp: Date.now() }, meta });
  }

  /** Attach the full plan trace exactly once, on the first tick after it resolves. */
  private drainFreshPlanMeta(): Partial<LlmDecisionMeta> {
    const trace = this.freshPlanTrace;
    if (trace === undefined) return {};
    this.freshPlanTrace = undefined;
    return {
      reason: trace.reason,
      confidence: trace.confidence,
      risk: trace.risk,
      plan: trace.plan.entries,
      latencyMs: trace.latencyMs,
      userPrompt: trace.userPrompt,
      systemPrompt: trace.systemPrompt,
      rawResponse: trace.rawResponse,
      model: trace.model,
      ...(trace.promptTokens === undefined ? {} : { promptTokens: trace.promptTokens }),
      ...(trace.completionTokens === undefined ? {} : { completionTokens: trace.completionTokens }),
      ...(trace.totalTokens === undefined ? {} : { totalTokens: trace.totalTokens }),
    };
  }

  /** Re-plan when an unhandled obstacle is on screen and no plan is in flight. */
  private async maybeReplan(): Promise<void> {
    if (this.planning) return;
    const snapshot = this.latest;
    if (snapshot === undefined) return;
    const unhandled = snapshot.obstacles.some((o) => o.x - PLAYER_X >= 1 && !this.planned.has(o.id));
    if (!unhandled) return;

    this.planning = true;
    try {
      const trace = await this.policy.planWithTrace(snapshot);
      const applyTick = (this.latest?.tick ?? snapshot.tick) + 1;
      this.schedule.merge(trace.plan.entries, applyTick);
      for (const o of snapshot.obstacles) if (o.x - PLAYER_X >= 1) this.planned.add(o.id);
      this.freshPlanTrace = trace;
      this.lastPlanTick = trace.plan.madeAtTick;
      this.lastModel = trace.model;
      console.log(
        `[dinoz/llm] plan @tick=${snapshot.tick} obstacles=${snapshot.obstacles.length} ` +
          `→ ${trace.plan.entries.length} jump(s) (${trace.model}, ${trace.latencyMs}ms, ` +
          `conf=${trace.confidence}) "${trace.reason}"`,
      );
    } catch (error) {
      console.error(`[dinoz/llm] planning failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.planning = false;
    }
    // New obstacles may have appeared while planning — re-check from the latest.
    void this.maybeReplan();
  }

  /** Keep `planned` to on-screen obstacles so future spawns re-trigger planning. */
  private prunePlanned(snapshot: Snapshot): void {
    const present = new Set(snapshot.obstacles.map((o) => o.id));
    for (const id of this.planned) if (!present.has(id)) this.planned.delete(id);
  }

  private send(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}
