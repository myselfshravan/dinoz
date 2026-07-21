import { AgentClient } from '@dinoz/agent-sdk';
import { HeuristicPolicy } from './HeuristicPolicy.ts';

/**
 * Heuristic agent entrypoint. Connects to the running game exactly like a
 * browser would and plays autonomously. The server cannot tell it apart from a
 * human — it only sees `hello` + a stream of actions.
 *
 *   DINOZ_WS_URL=ws://127.0.0.1:3100/ws npm -w @dinoz/agent-heuristic start
 */
const policy = new HeuristicPolicy();

new AgentClient(policy, {
  onGameOver: (snapshot) => {
    console.log(`[heuristic] final score: ${snapshot.score}`);
    process.exit(0);
  },
});
