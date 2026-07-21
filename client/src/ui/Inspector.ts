/**
 * Inspector — renders the "who is playing / what did they decide" panel.
 *
 * Pure DOM glue; no game logic and no LLM knowledge beyond rendering whatever
 * opaque trace the server relayed. When the LLM agent is driving the session,
 * the browser receives `peerAction` messages carrying the model's prompt and
 * response as `meta`, and this panel shows them.
 */

/** Shape of the LLM trace the agent puts in `meta`. All fields optional/defensive. */
export interface LlmTraceMeta {
  kind?: string;
  model?: string;
  latencyMs?: number;
  userPrompt?: string;
  rawResponse?: string;
  systemPrompt?: string;
  tick?: number;
}

export class Inspector {
  private readonly el: Record<string, HTMLElement>;

  constructor() {
    const byId = (id: string): HTMLElement => {
      const node = document.getElementById(id);
      if (node === null) throw new Error(`Inspector: #${id} missing`);
      return node;
    };
    this.el = {
      source: byId('insp-source'),
      model: byId('insp-model'),
      latency: byId('insp-latency'),
      action: byId('insp-action'),
      user: byId('insp-user'),
      raw: byId('insp-raw'),
      system: byId('insp-system'),
    };
  }

  /** Called when this browser is the one playing (human keyboard). */
  setHuman(): void {
    this.el.source!.textContent = 'human (you)';
    this.el.model!.textContent = '—';
    this.el.latency!.textContent = '—';
    this.el.user!.textContent = 'You are playing. Switch to 🧠 LLM to watch the model play.';
    this.el.raw!.textContent = '—';
    this.el.system!.textContent = '—';
  }

  /** Called while spectating the LLM but before any decision has arrived. */
  setWaitingForLlm(): void {
    this.el.source!.textContent = 'llm agent';
    this.el.model!.textContent = 'waiting…';
    this.el.latency!.textContent = '—';
    this.el.user!.textContent =
      'Waiting for the LLM agent to connect. Start it with:\n' +
      'GROQ_API_KEY=… npm -w @dinoz/agent-llm start';
    this.el.raw!.textContent = '—';
  }

  /** Record the human's own action (so the panel isn't static in human mode). */
  renderHumanAction(action: string): void {
    this.el.action!.textContent = action;
  }

  /** Render one relayed decision. Shows the LLM trace when present. */
  renderPeerAction(action: string, meta: unknown): void {
    this.el.action!.textContent = action;
    const trace = (typeof meta === 'object' && meta !== null ? meta : {}) as LlmTraceMeta;
    if (trace.kind === 'llm') {
      this.el.source!.textContent = 'llm agent';
      this.el.model!.textContent = trace.model ?? '(model)';
      this.el.latency!.textContent = trace.latencyMs !== undefined ? `${trace.latencyMs} ms` : '—';
      this.el.user!.textContent = trace.userPrompt ?? '—';
      this.el.raw!.textContent = trace.rawResponse && trace.rawResponse.length > 0 ? trace.rawResponse : '(empty)';
      this.el.system!.textContent = trace.systemPrompt ?? '—';
    } else {
      // Some other actor is driving; show the action without a model trace.
      this.el.source!.textContent = 'agent';
      this.el.raw!.textContent = action;
    }
  }
}
