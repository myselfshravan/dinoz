import type { DecisionInfo } from '../control/Controller.ts';

/**
 * Inspector — renders the "what did the model see / say" panel. Pure DOM glue;
 * no game logic. Updated whenever an automated controller makes a decision.
 */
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
      note: byId('insp-note'),
    };
  }

  /** Show that the LLM is unavailable (no API key on the server). */
  setLlmAvailable(available: boolean): void {
    this.el.note!.hidden = available;
  }

  /** Render one decision. Heuristic decisions show action only; LLM shows trace. */
  render(info: DecisionInfo): void {
    this.el.source!.textContent = info.source;
    this.el.action!.textContent = info.action.action;
    if (info.trace) {
      this.el.model!.textContent = info.trace.model;
      this.el.latency!.textContent = `${info.trace.latencyMs} ms`;
      this.el.user!.textContent = info.trace.userPrompt || '—';
      this.el.raw!.textContent = info.trace.rawResponse || '(empty)';
      this.el.system!.textContent = info.trace.systemPrompt || '—';
    } else {
      this.el.model!.textContent = '(local)';
      this.el.latency!.textContent = '~0 ms';
      this.el.raw!.textContent = info.action.action;
    }
  }

  /** Reset when switching to the human controller. */
  clear(): void {
    this.el.source!.textContent = 'human';
    this.el.model!.textContent = '—';
    this.el.latency!.textContent = '—';
    this.el.action!.textContent = '—';
    this.el.raw!.textContent = '—';
  }
}
