import { InputHandler } from './input/InputHandler.ts';
import { GameSocketClient } from './net/GameSocketClient.ts';
import { Renderer } from './render/Renderer.ts';
import { GameState } from './state/GameState.ts';
import { Inspector } from './ui/Inspector.ts';

/**
 * main — wires transport, rendering, input, and the mode indicator.
 *
 * The game MODE (human vs llm) is fixed by the SERVER at boot (DINOZ_MODE) — it
 * is NOT a runtime toggle. This removes the session races entirely: the browser
 * just connects, and the server's `welcome` tells it whether it is the driver
 * (human mode) or a spectator watching the LLM agent (llm mode). The on-screen
 * buttons reflect that server mode; switching means restarting the server with a
 * different DINOZ_MODE.
 */

const SESSION = 'default';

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
let seat: 'driver' | 'spectator' = 'driver';

const setStatus = (text: string): void => {
  connEl.textContent = text;
  connEl.classList.toggle('live', text.startsWith('Session'));
  connEl.classList.toggle('over', text.startsWith('Game over'));
};

/** Reflect the server-decided mode in the indicator buttons (read-only). */
function reflectMode(): void {
  humanBtn.setAttribute('aria-pressed', String(mode === 'human'));
  llmBtn.setAttribute('aria-pressed', String(mode === 'llm'));
  if (mode === 'human') inspector.setHuman();
  else inspector.setWaitingForLlm();
}

const client = new GameSocketClient({
  onSnapshot: (snapshot, receivedAtMs) => {
    state.update(snapshot, receivedAtMs);
    scoreEl.textContent = String(snapshot.score);
  },
  onStatus: setStatus,
  onWelcome: (info) => {
    mode = info.mode;
    seat = info.seat;
    renderer.setTickRate(info.tickRateHz);
    reflectMode();
  },
  onPeerAction: (action, meta) => {
    // In llm mode the browser spectates and renders the agent's relayed trace.
    if (mode === 'llm') inspector.renderPeerAction(action.action, meta);
  },
});

// Human input → actions. Only meaningful when the server seated us as driver
// (human mode). In llm mode `seat` is 'spectator' and keys are ignored locally;
// the server would ignore them anyway.
const input = new InputHandler((action) => {
  if (seat !== 'driver') return;
  client.sendAction(action);
  inspector.renderHumanAction(action.action);
});
input.attach();

// R restarts the current game (reconnect for a fresh session state). Works in
// human mode; in llm mode the agent owns restarts.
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
