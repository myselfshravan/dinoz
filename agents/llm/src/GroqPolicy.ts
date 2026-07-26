import type { ActionType, ActionPlan, RiskLevel, ScheduledAction, Snapshot } from '@dinoz/protocol';
import { difficultyTier } from '@dinoz/protocol';

import { airborneWindow } from './Schedule.ts';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const VALID_ACTIONS = new Set<ActionType>(['Idle', 'JumpShort', 'JumpLong']);

/** The dino's fixed column (mirrors DEFAULT_CONFIG.playerX — the locked rules). */
export const PLAYER_X = 4;
/** Jump a couple ticks EARLY by default; a late jump loses instantly. */
const DEFAULT_LEAD = 2;

/**
 * A full record of one planning decision — everything needed to SEE what the
 * model was asked, how it answered, and the timed plan it produced. Surfaced in
 * the browser's LLM inspector and consumed by the bench.
 */
export interface PlanTrace {
  readonly plan: ActionPlan;
  readonly reason: string;
  readonly confidence: number;
  readonly risk: RiskLevel;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly rawResponse: string;
  readonly model: string;
  readonly latencyMs: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

/**
 * The system prompt. The model is a PLANNER, not a per-tick reflex: it sees the
 * whole visible obstacle field (each with its exact arrival tick) and returns a
 * SCHEDULE of jumps. A local executor fires that schedule tick-by-tick, so model
 * latency never races the clock — the model only has to get the timing right.
 */
export const SYSTEM_PROMPT = [
  'You are the PLANNER for a Chrome-Dino-style endless runner on an integer grid.',
  'The dino is fixed at x=4. Cacti move toward it 1 cell per tick; a cactus at',
  'distance d reaches the dino in d ticks (given as `arrivesAtTick`). You LOSE',
  'instantly if a cactus reaches the dino while it is on the ground — so the dino',
  'must be airborne on each arrival tick.',
  'You do NOT act every tick. You output a PLAN: one jump per cactus you intend to',
  'clear, each bound to the tick it fires. A local executor runs the plan for you.',
  'Jump durations (committed once started):',
  '- "JumpShort": airborne ~6 ticks — use for a single lone cactus.',
  '- "JumpLong": airborne ~9 ticks — use for a 2-wide group, or tightly spaced',
  '  cacti where one float clears several. When unsure, prefer JumpLong.',
  'For each cactus you plan to clear, set atTick = arrivesAtTick minus a small',
  'lead (1-2) so you jump EARLY, never late. Ignore cacti with distance < 1.',
  'Respond with STRICT JSON ONLY, no prose, exactly this shape:',
  '{"plan":[{"forObstacleId":<int>,"action":"JumpShort"|"JumpLong","atTick":<int>}],',
  '"reason":"<one short sentence>","confidence":<0..1>,"risk":"low"|"med"|"high"}',
].join(' ');

/**
 * Structured input — the "series" the model reasons over: every visible obstacle
 * with its exact arrival tick, plus the dino state and difficulty. We pre-compute
 * `arrivesAtTick` so the model does timing decisions, not raw geometry.
 */
export function buildPlannerInput(snapshot: Snapshot): {
  readonly currentTick: number;
  readonly player: { readonly y: number; readonly grounded: boolean };
  readonly jump: { readonly shortTicks: number; readonly longTicks: number };
  readonly obstacles: ReadonlyArray<{ id: number; distance: number; arrivesAtTick: number; width: number }>;
  readonly score: number;
  readonly difficultyTier: number;
} {
  const T = snapshot.tick;
  const xs = snapshot.obstacles
    .filter((o) => o.x - PLAYER_X >= 1)
    .sort((a, b) => a.x - b.x);

  const obstacles = xs.map((o, i) => {
    const distance = o.x - PLAYER_X;
    // A group is a run of contiguous cells; report the width of the run this
    // cell begins (so the model can pick JumpLong for a 2-wide group).
    let width = 1;
    for (let k = i + 1; k < xs.length && xs[k]!.x === xs[k - 1]!.x + 1; k++) width++;
    return { id: o.id, distance, arrivesAtTick: T + distance, width };
  });

  return {
    currentTick: T,
    player: { y: snapshot.player.y, grounded: snapshot.player.y === 0 },
    jump: { shortTicks: airborneWindow('JumpShort'), longTicks: airborneWindow('JumpLong') },
    obstacles,
    score: snapshot.score,
    difficultyTier: difficultyTier(snapshot.score),
  };
}

/** Serialized structured input for the user message. */
export function buildUserPrompt(snapshot: Snapshot): string {
  return JSON.stringify(buildPlannerInput(snapshot));
}

/**
 * Clamp a planned apply-tick into the feasible window for its action so a
 * hallucinated tick can never break timing: the jump must be applied late enough
 * to be in the future (>= T+1) and early enough that its airborne window still
 * covers the obstacle's arrival.
 */
export function clampApplyTick(
  proposed: number | undefined,
  arrivesAtTick: number,
  action: ActionType,
  currentTick: number,
): number {
  const window = Math.max(1, airborneWindow(action));
  const earliest = Math.max(currentTick + 1, arrivesAtTick - window + 1);
  const latest = arrivesAtTick;
  const target = Number.isFinite(proposed) ? (proposed as number) : arrivesAtTick - DEFAULT_LEAD;
  return Math.min(latest, Math.max(earliest, target));
}

/** Extract a valid action from free-form model text; defaults to Idle. Kept as a
 * secondary fallback for models that ignore JSON mode. */
export function actionFromModelText(text: string): ActionType {
  const match = text.match(/\b(Idle|JumpShort|JumpLong)\b/);
  const value = match?.[1];
  return value !== undefined && VALID_ACTIONS.has(value as ActionType) ? (value as ActionType) : 'Idle';
}

const VALID_RISK = new Set<RiskLevel>(['low', 'med', 'high']);

/**
 * Parse and VALIDATE a model reply into a timed plan. Never throws. A valid JSON
 * object — even one with an empty `plan` — is respected (the model may correctly
 * decide nothing is imminent). Only when JSON parsing fails do we salvage a
 * single jump from a bare action word (secondary fallback). Any leftover gap is
 * covered by the executor's safety-governor. Each kept entry references a real
 * upcoming obstacle, a valid jump, and an apply-tick clamped to the feasible
 * window so a hallucinated tick can never break timing.
 */
export function parsePlanResponse(rawResponse: string, snapshot: Snapshot): {
  entries: ScheduledAction[];
  reason: string;
  confidence: number;
  risk: RiskLevel;
} {
  const T = snapshot.tick;
  // Index upcoming obstacles by id with their arrival tick.
  const arrivals = new Map<number, number>();
  for (const o of snapshot.obstacles) {
    const distance = o.x - PLAYER_X;
    if (distance >= 1) arrivals.set(o.id, T + distance);
  }

  let parsed: Record<string, unknown> | undefined;
  try {
    const v = JSON.parse(rawResponse) as unknown;
    if (typeof v === 'object' && v !== null) parsed = v as Record<string, unknown>;
  } catch {
    parsed = undefined;
  }

  if (parsed !== undefined) {
    const rawPlan = Array.isArray(parsed.plan) ? parsed.plan : [];
    const entries: ScheduledAction[] = [];
    for (const raw of rawPlan) {
      if (typeof raw !== 'object' || raw === null) continue;
      const e = raw as Record<string, unknown>;
      const action = e.action;
      if (action !== 'JumpShort' && action !== 'JumpLong') continue;
      const id = typeof e.forObstacleId === 'number' ? e.forObstacleId : undefined;
      if (id === undefined) continue;
      const arrivesAtTick = arrivals.get(id);
      if (arrivesAtTick === undefined) continue; // unknown / already-passed obstacle
      const proposed = typeof e.atTick === 'number' ? e.atTick : undefined;
      const atTick = clampApplyTick(proposed, arrivesAtTick, action, T);
      entries.push({ atTick, action, forObstacleId: id, leadTicks: arrivesAtTick - atTick });
    }
    entries.sort((a, b) => a.atTick - b.atTick);
    const reason = typeof parsed.reason === 'string' ? parsed.reason : '';
    const confidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.min(1, Math.max(0, parsed.confidence))
        : 0;
    const risk = VALID_RISK.has(parsed.risk as RiskLevel) ? (parsed.risk as RiskLevel) : 'med';
    return { entries, reason, confidence, risk };
  }

  // JSON failed — salvage a single jump for the nearest obstacle if the model
  // named one in prose. (A model that ignores JSON mode still stays alive.)
  const action = actionFromModelText(rawResponse);
  let nearestId: number | undefined;
  let nearestArrival = Infinity;
  for (const [id, arrivesAtTick] of arrivals) {
    if (arrivesAtTick < nearestArrival) {
      nearestArrival = arrivesAtTick;
      nearestId = id;
    }
  }
  if (action !== 'Idle' && nearestId !== undefined) {
    const atTick = clampApplyTick(undefined, nearestArrival, action, T);
    return {
      entries: [{ atTick, action, forObstacleId: nearestId, leadTicks: nearestArrival - atTick }],
      reason: 'text-fallback',
      confidence: 0.3,
      risk: 'high',
    };
  }
  return { entries: [], reason: '', confidence: 0, risk: 'high' };
}

export class GroqPolicy {
  readonly name = 'llm';
  private readonly debug = process.env.DINOZ_DEBUG === '1';

  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
    private readonly timeoutMs = 5_000,
  ) {}

  /**
   * Token budget. Reasoning models (gpt-oss) spend tokens on hidden reasoning
   * before the visible answer, so a tiny budget yields empty content; a plan of a
   * few obstacles fits comfortably in 512.
   */
  private readonly maxTokens = 512;

  private supportsReasoningEffort(): boolean {
    return /gpt-oss|reason/i.test(this.model);
  }

  /** Produce a timed plan from the current snapshot, with a full trace. */
  async planWithTrace(snapshot: Snapshot): Promise<PlanTrace> {
    const userPrompt = buildUserPrompt(snapshot);
    const startedAt = performance.now();
    const requestPayload = {
      model: this.model,
      temperature: 0,
      max_tokens: this.maxTokens,
      // Ask for a JSON object so the plan comes back machine-readable.
      response_format: { type: 'json_object' },
      ...(this.supportsReasoningEffort() ? { reasoning_effort: 'low' } : {}),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    };
    this.log('groq-request-payload', requestPayload);

    const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(requestPayload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const responseText = await response.text();
    this.log('groq-response-text', { status: response.status, ok: response.ok, body: responseText });
    let payload: {
      choices?: Array<{ message?: { content?: unknown; reasoning?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    try {
      payload = JSON.parse(responseText) as typeof payload;
    } catch {
      payload = {};
    }

    if (!response.ok) throw new Error(`Groq request failed (${response.status}).`);
    const message = payload.choices?.[0]?.message;
    const content = typeof message?.content === 'string' ? message.content : '';
    const reasoning = typeof message?.reasoning === 'string' ? message.reasoning : '';
    const rawResponse = content.length > 0 ? content : reasoning;
    const latencyMs = Math.round(performance.now() - startedAt);

    const { entries, reason, confidence, risk } = parsePlanResponse(rawResponse, snapshot);

    return {
      plan: { madeAtTick: snapshot.tick, entries },
      reason,
      confidence,
      risk,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt,
      rawResponse,
      model: this.model,
      latencyMs,
      ...(payload.usage?.prompt_tokens !== undefined ? { promptTokens: payload.usage.prompt_tokens } : {}),
      ...(payload.usage?.completion_tokens !== undefined ? { completionTokens: payload.usage.completion_tokens } : {}),
      ...(payload.usage?.total_tokens !== undefined ? { totalTokens: payload.usage.total_tokens } : {}),
    };
  }

  /** Logs request/response bodies only; authorization headers are never logged. */
  private log(event: string, payload: unknown): void {
    if (this.debug) console.debug(`[dinoz/llm] ${event}`, payload);
  }
}
