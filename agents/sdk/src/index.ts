/**
 * @dinoz/agent-sdk — the SDK external agents use to connect to the game.
 *
 * Every agent, regardless of how it decides (heuristic, RL, LLM, remote), does
 * two things:
 *   1. implement `Policy.decide(snapshot) -> Action`
 *   2. hand it to `AgentClient`, which speaks the same WebSocket protocol as the
 *      browser. The server never learns who is playing.
 *
 * `AgentPlayer` ensures a slow/async policy never stalls the simulation: it
 * replays the last decision until a new one is ready (latency = difficulty).
 */
export type { Policy } from './Policy.ts';
export { AgentPlayer } from './AgentPlayer.ts';
export { AgentClient, type AgentClientOptions } from './AgentClient.ts';
