import type { Action, Snapshot } from '@dinoz/protocol';
import type { Policy } from '@dinoz/agent-sdk';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const VALID_ACTIONS = new Set<Action['action']>(['Idle', 'JumpShort', 'JumpLong']);

/**
 * A full record of one model decision — everything needed to SEE what the model
 * was asked and how it answered. Returned by decideWithTrace and surfaced in the
 * browser's LLM panel so the model's reasoning is fully observable.
 */
export interface DecisionTrace {
  readonly action: Action;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly rawResponse: string;
  readonly model: string;
  readonly latencyMs: number;
}

/** The system prompt. Describes the CURRENT, simplified mechanics (no birds). */
export const SYSTEM_PROMPT = [
  'You are the controller for a Chrome-Dino-style runner. Decide ONE action per turn.',
  'The player stays at x=4. Cacti move toward it: their distance shrinks by 1 each turn.',
  'The input gives you `nearestDistance` = cells between the player and the closest cactus',
  '(so nearestDistance=1 means it hits NEXT turn). `groupAhead` is true if that cactus is 2 wide.',
  'RULES — follow exactly:',
  '- If nearestDistance is between 1 and 8 (inclusive): reply "JumpLong".',
  '  ("JumpLong" floats long enough to safely clear the cactus from this range,',
  '   even accounting for your own reaction delay.)',
  '- Otherwise (nearestDistance is null, or 9+): reply "Idle".',
  'Jump EARLY rather than late — a late jump loses instantly.',
  'Reply with EXACTLY one word and nothing else: Idle, JumpShort, or JumpLong.',
].join(' ');

/** Extract a valid action from free-form model text; defaults to Idle. */
export function actionFromModelText(text: string): Action {
  const match = text.match(/\b(Idle|JumpShort|JumpLong)\b/);
  const value = match?.[1];
  return { action: value !== undefined && VALID_ACTIONS.has(value as Action['action']) ? (value as Action['action']) : 'Idle' };
}

const PLAYER_X = 4;

/**
 * Compact, model-friendly view of the snapshot. We pre-compute the two facts the
 * policy actually needs — `nearestDistance` and `groupAhead` — so the model does
 * simple rule-following rather than error-prone geometry. Raw obstacle xs are
 * included for context/observability.
 */
export function buildUserPrompt(snapshot: Snapshot): string {
  const xs = snapshot.obstacles
    .map((o) => o.x)
    .filter((x) => x >= PLAYER_X)
    .sort((a, b) => a - b);

  const nearestX = xs[0];
  const nearestDistance = nearestX === undefined ? null : nearestX - PLAYER_X;
  const groupAhead = nearestX !== undefined && xs.includes(nearestX + 1);

  return JSON.stringify({
    playerY: snapshot.player.y,
    nearestDistance,
    groupAhead,
    obstacleXs: xs,
    score: snapshot.score,
  });
}

export class GroqPolicy implements Policy {
  readonly name = 'llm';
  private readonly debug = process.env.DINOZ_DEBUG === '1';

  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
    private readonly timeoutMs = 5_000,
  ) {}

  /**
   * Token budget for the reply. Reasoning models (e.g. gpt-oss) spend tokens on
   * hidden reasoning BEFORE the visible answer, so a tiny budget yields an empty
   * `content`. 512 leaves room to finish reasoning and still emit the one-word
   * action. `reasoning_effort: low` keeps that overhead (and latency) small.
   */
  private readonly maxTokens = 512;

  /** Only reasoning models (gpt-oss, o-series-style) accept `reasoning_effort`. */
  private supportsReasoningEffort(): boolean {
    return /gpt-oss|reason/i.test(this.model);
  }

  async decide(snapshot: Snapshot): Promise<Action> {
    return (await this.decideWithTrace(snapshot)).action;
  }

  /** Like decide(), but returns the full prompt/response trace for visibility. */
  async decideWithTrace(snapshot: Snapshot): Promise<DecisionTrace> {
    const userPrompt = buildUserPrompt(snapshot);
    const startedAt = performance.now();
    const requestPayload = {
      model: this.model,
      temperature: 0,
      max_tokens: this.maxTokens,
      // `reasoning_effort` is ONLY valid for reasoning models (e.g. gpt-oss);
      // plain models (llama-*) reject it with a 400. Send it only when relevant.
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
    };
    try {
      payload = JSON.parse(responseText) as typeof payload;
    } catch {
      payload = {};
    }
    this.log('groq-response-payload', { status: response.status, ok: response.ok, body: payload, rawBody: responseText });

    if (!response.ok) throw new Error(`Groq request failed (${response.status}).`);
    const message = payload.choices?.[0]?.message;
    const content = typeof message?.content === 'string' ? message.content : '';
    // Reasoning models may leave `content` empty and put text in `reasoning`;
    // fall back to it so we can still extract the intended action.
    const reasoning = typeof message?.reasoning === 'string' ? message.reasoning : '';
    const rawResponse = content.length > 0 ? content : reasoning;
    const latencyMs = Math.round(performance.now() - startedAt);

    return {
      action: actionFromModelText(rawResponse),
      systemPrompt: SYSTEM_PROMPT,
      userPrompt,
      rawResponse,
      model: this.model,
      latencyMs,
    };
  }

  /** Logs request/response bodies only; authorization headers are never logged. */
  private log(event: string, payload: unknown): void {
    if (this.debug) console.debug(`[dinoz/llm] ${event}`, payload);
  }
}
