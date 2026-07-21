import type { Action, Snapshot } from '@dinoz/protocol';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const VALID_ACTIONS = new Set<Action['action']>(['Idle', 'JumpShort', 'JumpLong']);

export function actionFromModelText(text: string): Action {
  const match = text.match(/\b(Idle|JumpShort|JumpLong)\b/);
  return { action: match?.[1] !== undefined && VALID_ACTIONS.has(match[1] as Action['action']) ? match[1] as Action['action'] : 'Idle' };
}

export class GroqPolicy {
  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
  ) {}

  async decide(snapshot: Snapshot): Promise<Action> {
    const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        max_tokens: 8,
        messages: [
          {
            role: 'system',
            content: 'You control a grid runner. Reply with exactly one action: Idle, JumpShort, or JumpLong. A cactus at x=4 collides with a grounded player; a bird at x=4 collides with an airborne player. Prefer Idle unless an immediate move is necessary.',
          },
          { role: 'user', content: JSON.stringify(snapshot) },
        ],
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Groq request failed (${response.status}).`);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = payload.choices?.[0]?.message?.content;
    return actionFromModelText(typeof content === 'string' ? content : 'Idle');
  }
}
