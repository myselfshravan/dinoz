import { InputHandler } from './input/InputHandler.ts';
import { GameSocketClient } from './net/GameSocketClient.ts';
import { Renderer } from './render/Renderer.ts';
import { GameState } from './state/GameState.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
const status = document.querySelector<HTMLElement>('#status');
if (canvas === null || status === null) throw new Error('Dinoz page is missing required elements.');

const state = new GameState();
const renderer = new Renderer(canvas, state);

const client = new GameSocketClient({
  onSnapshot: (snapshot, receivedAtMs) => state.update(snapshot, receivedAtMs),
  onStatus: (message) => {
    status.textContent = message;
  },
  onWelcome: (tickRateHz) => renderer.setTickRate(tickRateHz),
});

// Input → actions. The handler contains no game rules; it only maps keys.
const input = new InputHandler((action) => client.sendAction(action));
input.attach();

// R restarts by opening a fresh session (the server is authoritative on reset).
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyR') client.connect();
});

renderer.start();
client.connect();
