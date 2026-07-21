import { InputHandler } from './input/InputHandler.ts';
import { GameSocketClient } from './net/GameSocketClient.ts';
import { Renderer } from './render/Renderer.ts';
import { GameState } from './state/GameState.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
const status = document.querySelector<HTMLElement>('#status');
if (canvas === null || status === null) throw new Error('Dinoz page is missing required elements.');

const state = new GameState();
const renderer = new Renderer(canvas);
state.subscribe((snapshot) => renderer.render(snapshot));
renderer.render(state.current);

const client = new GameSocketClient((snapshot) => state.update(snapshot), (message) => { status.textContent = message; });
new InputHandler((action) => client.sendAction(action)).attach();
client.connect();
