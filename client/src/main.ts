import { InputHandler } from './input/InputHandler.ts';
import { GameSocketClient } from './net/GameSocketClient.ts';
import { Renderer } from './render/Renderer.ts';
import { GameState } from './state/GameState.ts';
import { Inspector } from './ui/Inspector.ts';

/**
 * main — wires transport, rendering, input, and the Human/LLM toggle.
 *
 * The browser and the LLM agent share ONE session so the human can either play
 * it (Human mode) or watch the agent play it (LLM mode). The client stays
 * agnostic of the LLM: in LLM mode it simply spectates and renders whatever
 * opaque trace the server relays via `peerAction`.
 */

// Human plays their own session; the LLM agent drives a separate 'llm' session
// which the browser spectates. Separate seats mean the two never fight for the
// same seat.
const HUMAN_SESSION = 'default';
const LLM_SESSION = 'llm';

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (el === null) throw new Error(`missing element: ${sel}`);
  return el;
};

const canvas = $<HTMLCanvasElement>('#game');
const scoreEl = $('#score');
const connEl = $('#conn');
const humanBtn = $<HTMLButtonElement>('#ctl-human');
const llmBtn = $<HTMLButtonElement>('#ctl-llm');

const state = new GameState();
const renderer = new Renderer(canvas, state);
const inspector = new Inspector();

type Mode = 'human' | 'llm';
let mode: Mode = 'human';

const setStatus = (text: string): void => {
  connEl.textContent = text;
  connEl.classList.toggle('live', text.startsWith('Session'));
  connEl.classList.toggle('over', text.startsWith('Game over'));
};

const client = new GameSocketClient({
  onSnapshot: (snapshot, receivedAtMs) => {
    state.update(snapshot, receivedAtMs);
    scoreEl.textContent = String(snapshot.score);
  },
  onStatus: setStatus,
  onWelcome: (tickRateHz) => renderer.setTickRate(tickRateHz),
  onPeerAction: (action, meta) => {
    // Only meaningful while spectating the LLM; render its relayed trace.
    if (mode === 'llm') inspector.renderPeerAction(action.action, meta);
  },
});

// Human input → actions. The handler contains no game rules; only key mapping.
const input = new InputHandler((action) => {
  if (mode !== 'human') return; // in LLM mode the agent drives the seat
  client.sendAction(action);
  inspector.renderHumanAction(action.action);
});
input.attach();

function applyMode(next: Mode): void {
  mode = next;
  humanBtn.setAttribute('aria-pressed', String(next === 'human'));
  llmBtn.setAttribute('aria-pressed', String(next === 'llm'));

  if (next === 'human') {
    inspector.setHuman();
    // Drive the human session directly.
    client.connect({ sessionId: HUMAN_SESSION });
  } else {
    inspector.setWaitingForLlm();
    // Spectate the LLM session; the separate LLM agent drives it.
    client.connect({ sessionId: LLM_SESSION, spectator: true });
  }
}

humanBtn.addEventListener('click', () => applyMode('human'));
llmBtn.addEventListener('click', () => applyMode('llm'));

// R restarts (human mode): reconnect for a fresh session state.
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyR') applyMode(mode);
});

renderer.start();
applyMode('human');
