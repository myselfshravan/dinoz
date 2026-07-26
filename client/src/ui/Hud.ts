/**
 * Hud — the live performance panel. It reads the authoritative snapshot stream
 * (score, survival, difficulty) and the LLM decision `meta` stream (relayed as
 * peerAction) to show, in real time, how the agent is doing: decisions/sec,
 * latency, tokens, confidence, plan coverage and jump lead. Pure DOM + small
 * rolling accumulators; no game logic.
 */

import { difficultyTier, isLlmDecisionMeta, type Snapshot } from '@dinoz/protocol';

const WINDOW_MS = 3000;

export class Hud {
  private readonly el: Record<string, HTMLElement>;
  private best = 0;
  private isLlm = false;
  // Rolling samples (timestamped so they age out of the window).
  private planTimes: number[] = [];
  private latencies: number[] = [];
  private fires: Array<{ t: number; plan: boolean }> = [];
  private leads: number[] = [];
  private lastTokens = 0;
  private lastConfidence: number | undefined;

  constructor() {
    const byId = (id: string): HTMLElement => {
      const n = document.getElementById(id);
      if (n === null) throw new Error(`Hud: #${id} missing`);
      return n;
    };
    this.el = {
      score: byId('hud-score'), best: byId('hud-best'), time: byId('hud-time'), level: byId('hud-level'),
      dps: byId('hud-dps'), latency: byId('hud-latency'), tokens: byId('hud-tokens'),
      conf: byId('hud-conf'), cov: byId('hud-cov'), lead: byId('hud-lead'),
    };
    this.best = Number(localStorage.getItem('dinoz-best') ?? 0) || 0;
    this.el.best!.textContent = String(this.best);
  }

  /** Dim the LLM-only tiles in human mode; light them up when the LLM drives. */
  setMode(isLlm: boolean): void {
    this.isLlm = isLlm;
    for (const id of ['tile-dps', 'tile-latency', 'tile-tokens', 'tile-conf', 'tile-cov', 'tile-lead']) {
      document.getElementById(id)?.classList.toggle('dim', !isLlm);
    }
    if (!isLlm) {
      for (const k of ['dps', 'latency', 'tokens', 'conf', 'cov', 'lead']) this.el[k]!.textContent = '—';
    }
  }

  onSnapshot(snapshot: Snapshot, tickRateHz: number): void {
    this.el.score!.textContent = String(snapshot.score);
    this.el.level!.textContent = String(difficultyTier(snapshot.score) + 1);
    const seconds = tickRateHz > 0 ? snapshot.tick / tickRateHz : 0;
    this.el.time!.innerHTML = `${seconds.toFixed(1)}<small>s</small>`;
    if (snapshot.score > this.best) {
      this.best = snapshot.score;
      this.el.best!.textContent = String(this.best);
      localStorage.setItem('dinoz-best', String(this.best));
    }
  }

  onDecision(meta: unknown, now: number): void {
    if (!this.isLlm || !isLlmDecisionMeta(meta)) return;

    // A jump fire (from plan or safety) feeds the coverage + lead stats.
    if (meta.action === 'JumpShort' || meta.action === 'JumpLong') {
      this.fires.push({ t: now, plan: meta.source === 'plan' });
      if (meta.source === 'plan' && meta.leadTicks !== undefined) this.leads.push(meta.leadTicks);
    }
    // A fresh plan carries latency/tokens/confidence (attached only on plan ticks).
    if (meta.latencyMs !== undefined) {
      this.planTimes.push(now);
      this.latencies.push(meta.latencyMs);
      if (meta.totalTokens !== undefined) this.lastTokens = meta.totalTokens;
      if (meta.confidence !== undefined) this.lastConfidence = meta.confidence;
    }
    this.trim(now);
    this.render();
  }

  private trim(now: number): void {
    this.planTimes = this.planTimes.filter((t) => now - t <= WINDOW_MS);
    this.fires = this.fires.filter((f) => now - f.t <= WINDOW_MS * 3);
    if (this.latencies.length > 20) this.latencies = this.latencies.slice(-20);
    if (this.leads.length > 20) this.leads = this.leads.slice(-20);
  }

  private render(): void {
    this.el.dps!.innerHTML = `${(this.planTimes.length / (WINDOW_MS / 1000)).toFixed(1)}<small>/s</small>`;
    this.el.latency!.innerHTML = `${Math.round(median(this.latencies))}<small>ms</small>`;
    this.el.tokens!.textContent = this.lastTokens > 0 ? String(this.lastTokens) : '—';
    this.el.conf!.textContent = this.lastConfidence !== undefined ? this.lastConfidence.toFixed(2) : '—';
    const planFires = this.fires.filter((f) => f.plan).length;
    const cov = this.fires.length === 0 ? 1 : planFires / this.fires.length;
    this.el.cov!.innerHTML = `${Math.round(cov * 100)}<small>%</small>`;
    this.el.lead!.innerHTML = this.leads.length ? `${mean(this.leads).toFixed(1)}<small>t</small>` : '—';
  }

  /** Reset per-game rolling stats (called on a fresh game). */
  resetGame(): void {
    this.planTimes = [];
    this.fires = [];
  }
}

function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}
