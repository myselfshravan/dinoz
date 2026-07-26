/**
 * Inspector — renders "who is playing and what they decided". When the LLM agent
 * drives, the browser receives `peerAction` messages carrying a typed
 * LlmDecisionMeta (the model's input series, its timed plan, and each fired jump).
 * This panel shows the current prompt/plan and a scrolling decision TIMELINE — the
 * visible "series of input vs output". Pure DOM glue; no game logic.
 */

import { isLlmDecisionMeta, type LlmDecisionMeta } from '@dinoz/protocol';

const MAX_ROWS = 14;

export class Inspector {
  private readonly el: Record<string, HTMLElement>;
  private readonly timeline: HTMLElement;
  private clearedTimeline = false;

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
      risk: byId('insp-risk'),
      action: byId('insp-action'),
      user: byId('insp-user'),
      raw: byId('insp-raw'),
      system: byId('insp-system'),
    };
    this.timeline = byId('insp-timeline');
  }

  setHuman(): void {
    this.el.source!.textContent = 'human (you)';
    this.el.model!.textContent = '—';
    this.el.latency!.textContent = '—';
    this.el.risk!.textContent = '—';
    this.el.user!.textContent = 'You are playing. Switch to 🧠 LLM to watch the model plan and play.';
    this.el.raw!.textContent = '—';
  }

  setWaitingForLlm(): void {
    this.el.source!.textContent = 'llm agent';
    this.el.model!.textContent = 'waiting…';
    this.el.user!.textContent =
      'Waiting for the LLM agent to connect. Start it with:\n' +
      'DINOZ_MODE=llm ./scripts/start.sh   (needs GROQ_API_KEY)';
    this.el.raw!.textContent = '—';
  }

  /** Record the human's own jump on the timeline so the panel isn't static. */
  renderHumanAction(action: string): void {
    this.el.action!.textContent = action;
    if (action === 'JumpShort' || action === 'JumpLong') {
      this.prepend(this.row('you', action, 'keyboard', 'human'));
    }
  }

  /** Render one relayed decision from the LLM agent. */
  renderPeerAction(action: string, meta: unknown): void {
    this.el.action!.textContent = action;
    if (!isLlmDecisionMeta(meta)) {
      this.el.source!.textContent = 'agent';
      return;
    }
    this.el.source!.textContent = 'llm agent';
    if (meta.model) this.el.model!.textContent = meta.model;

    // A fresh plan carries the full input/output; render it + a PLAN timeline row.
    if (meta.userPrompt !== undefined) {
      this.el.latency!.textContent = meta.latencyMs !== undefined ? `${meta.latencyMs} ms` : '—';
      this.el.risk!.textContent = meta.risk ?? '—';
      this.el.user!.textContent = pretty(meta.userPrompt);
      this.el.raw!.textContent = meta.rawResponse && meta.rawResponse.length > 0 ? meta.rawResponse : '(empty)';
      if (meta.systemPrompt) this.el.system!.textContent = meta.systemPrompt;
      this.prepend(this.planRow(meta));
    }

    // A fired jump gets a compact timing row.
    if (action === 'JumpShort' || action === 'JumpLong') {
      const detail = meta.forObstacleId !== undefined ? `obs#${meta.forObstacleId} · lead ${meta.leadTicks ?? 0}t` : 'imminent';
      this.prepend(this.row(tickLabel(meta.firedAtTick), action, detail, meta.source ?? 'plan'));
    }
  }

  // ---- timeline row builders ------------------------------------------------

  private planRow(meta: LlmDecisionMeta): HTMLElement {
    const jumps = meta.plan?.length ?? 0;
    const conf = meta.confidence !== undefined ? ` · conf ${meta.confidence.toFixed(2)}` : '';
    const reason = meta.reason ? ` · "${meta.reason}"` : '';
    const tag = meta.totalTokens !== undefined ? `${meta.totalTokens}tok` : `${meta.latencyMs ?? '?'}ms`;
    const row = this.row(tickLabel(meta.plannedAtTick), 'PLAN', `${jumps} jump(s)${reason}${conf}`, 'plan');
    row.classList.add('plan');
    row.querySelector('.tag')!.textContent = tag;
    return row;
  }

  private row(tick: string, action: string, desc: string, source: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'row';
    const actClass = action === 'JumpLong' ? 'jl' : action === 'JumpShort' ? 'js' : '';
    const tagClass = source === 'safety' ? 'safety' : source === 'plan' ? 'plan' : '';
    row.innerHTML =
      `<span class="tk">${tick}</span>` +
      `<span class="act ${actClass}">${short(action)}</span>` +
      `<span class="desc">${escapeHtml(desc)}</span>` +
      `<span class="tag ${tagClass}">${escapeHtml(source)}</span>`;
    return row;
  }

  private prepend(row: HTMLElement): void {
    if (!this.clearedTimeline) {
      this.timeline.replaceChildren();
      this.clearedTimeline = true;
    }
    this.timeline.prepend(row);
    while (this.timeline.childElementCount > MAX_ROWS) this.timeline.lastElementChild?.remove();
  }
}

function tickLabel(tick: number | undefined): string {
  return tick === undefined ? '—' : `t${tick}`;
}
function short(action: string): string {
  return action === 'JumpLong' ? 'JUMP·L' : action === 'JumpShort' ? 'JUMP·S' : action;
}
function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
