import { InputHandler } from './input/InputHandler.ts';
import { GameSocketClient } from './net/GameSocketClient.ts';
import { Renderer } from './render/Renderer.ts';
import { GameState } from './state/GameState.ts';
import { Inspector } from './ui/Inspector.ts';
import { Hud } from './ui/Hud.ts';

/**
 * main — wires transport, rendering, input, the live HUD, and the model inspector.
 *
 * The game MODE (human vs llm) is fixed by the SERVER at boot (DINOZ_MODE) — not a
 * runtime toggle. The browser connects; the server's `welcome` says whether it is
 * the driver (human mode) or a spectator watching the LLM agent (llm mode). The
 * on-screen buttons only reflect that mode.
 */

const SESSION = 'default';

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (el === null) throw new Error(`missing element: ${sel}`);
  return el;
};

const canvas = $<HTMLCanvasElement>('#game');
const connEl = $('#conn');
const humanBtn = $<HTMLButtonElement>('#ctl-human');
const llmBtn = $<HTMLButtonElement>('#ctl-llm');

const state = new GameState();
const renderer = new Renderer(canvas, state);
const inspector = new Inspector();
const hud = new Hud();

type Mode = 'human' | 'llm';
let mode: Mode = 'human';
let seat: 'driver' | 'spectator' = 'driver';
let tickRateHz = 10;
let lastTick = 0;

const setStatus = (text: string): void => {
  connEl.textContent = text;
  connEl.classList.toggle('live', text.startsWith('Session'));
  connEl.classList.toggle('over', text.startsWith('Game over'));
};

/** Reflect the server-decided mode in the indicator buttons + panels. */
function reflectMode(): void {
  humanBtn.setAttribute('aria-pressed', String(mode === 'human'));
  llmBtn.setAttribute('aria-pressed', String(mode === 'llm'));
  hud.setMode(mode === 'llm');
  if (mode === 'human') inspector.setHuman();
  else inspector.setWaitingForLlm();
}

const client = new GameSocketClient({
  onSnapshot: (snapshot, receivedAtMs) => {
    if (snapshot.tick < lastTick) hud.resetGame(); // a fresh game started
    lastTick = snapshot.tick;
    state.update(snapshot, receivedAtMs);
    hud.onSnapshot(snapshot, tickRateHz);
  },
  onStatus: setStatus,
  onWelcome: (info) => {
    mode = info.mode;
    seat = info.seat;
    tickRateHz = info.tickRateHz;
    renderer.setTickRate(info.tickRateHz);
    reflectMode();
  },
  onPeerAction: (action, meta) => {
    // In llm mode the browser spectates: render the agent's plan + timing live.
    if (mode !== 'llm') return;
    renderer.noteAction(action.action); // shape the jump arc to the agent's choice
    inspector.renderPeerAction(action.action, meta);
    hud.onDecision(meta, performance.now());
  },
});

// Human input → actions. Only meaningful when seated as driver (human mode).
const input = new InputHandler((action) => {
  if (seat !== 'driver') return;
  client.sendAction(action);
  renderer.noteAction(action.action); // shape the jump arc to short vs long
  inspector.renderHumanAction(action.action);
});
input.attach();

// R restarts (reconnect for a fresh session). In llm mode the agent owns restarts.
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyR') client.connect({ sessionId: SESSION });
});

// The mode buttons are indicators, not controls — clicking explains how to switch.
const explainSwitch = (): void => {
  setStatus('Mode is set by the server — restart with DINOZ_MODE=human|llm to switch.');
};
humanBtn.addEventListener('click', explainSwitch);
llmBtn.addEventListener('click', explainSwitch);

renderer.start();
client.connect({ sessionId: SESSION });
