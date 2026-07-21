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
  'You control a Chrome-Dino-style grid runner.',
  'The player is fixed at x=4. Obstacles (cacti, on the ground) move left by 1 each tick.',
  'You LOSE if an obstacle reaches x=4 while the player is on the ground (y=0).',
  'Actions:',
  '- "Idle": stay on the ground.',
  '- "JumpShort": a short hop that clears a single obstacle.',
  '- "JumpLong": a longer float that clears a 2-wide obstacle group.',
  'Jump a little BEFORE the nearest obstacle reaches you (roughly when it is 1-3 cells away).',
  'If two obstacles are adjacent, use JumpLong. Otherwise prefer Idle until a jump is needed.',
  'Reply with EXACTLY one word: Idle, JumpShort, or JumpLong.',
].join(' ');

/** Extract a valid action from free-form model text; defaults to Idle. */
export function actionFromModelText(text: string): Action {
  const match = text.match(/\b(Idle|JumpShort|JumpLong)\b/);
  const value = match?.[1];
  return { action: value !== undefined && VALID_ACTIONS.has(value as Action['action']) ? (value as Action['action']) : 'Idle' };
}

/** Compact, model-friendly view of the snapshot (only what matters to decide). */
export function buildUserPrompt(snapshot: Snapshot): string {
  const obstacles = snapshot.obstacles
    .filter((o) => o.x >= 0)
    .sort((a, b) => a.x - b.x)
    .map((o) => o.x);
  return JSON.stringify({
    playerX: 4,
    playerY: snapshot.player.y,
    obstacleXs: obstacles,
    score: snapshot.score,
  });
}

export class GroqPolicy implements Policy {
  readonly name = 'llm';

  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
    private readonly timeoutMs = 5_000,
  ) {}

  async decide(snapshot: Snapshot): Promise<Action> {
    return (await this.decideWithTrace(snapshot)).action;
  }

  /** Like decide(), but returns the full prompt/response trace for visibility. */
  async decideWithTrace(snapshot: Snapshot): Promise<DecisionTrace> {
    const userPrompt = buildUserPrompt(snapshot);
    const startedAt = performance.now();

    const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        max_tokens: 8,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Groq request failed (${response.status}).`);
    }

    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = payload.choices?.[0]?.message?.content;
    const rawResponse = typeof content === 'string' ? content : '';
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
}
