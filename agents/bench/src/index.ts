/**
 * Dinoz benchmark CLI — "how well is the agent performing?"
 *
 *   npm run bench                 # deterministic mock planner (default)
 *   BENCH_POLICY=heuristic npm run bench
 *   BENCH_GROQ=1 npm run bench    # the REAL model, real-time (needs GROQ_API_KEY)
 *
 * Knobs (env): BENCH_POLICY=mock|heuristic|groq, BENCH_GAMES=<n>,
 * BENCH_MAXTICKS=<n>, BENCH_LATENCY_TICKS=<n> (mock), GROQ_MODEL=<id>.
 * Prints a summary + per-game table and writes a JSON report under reports/.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GroqPolicy } from '@dinoz/agent-llm/policy';
import { simulateGroq, simulateHeuristic, simulatePlanned } from './simulate.ts';
import { summarize, type GameMetrics } from './metrics.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

const SEEDS = [1, 2, 3, 7, 13, 42, 99, 123, 777, 2024, 4242, 8080, 31337, 271828, 161803];

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

async function main(): Promise<void> {
  const groqOptedIn = process.env.BENCH_GROQ === '1' || process.env.BENCH_POLICY === 'groq';
  const policy = groqOptedIn ? 'groq' : (process.env.BENCH_POLICY ?? 'mock');
  const maxTicks = envInt('BENCH_MAXTICKS', 3000);
  const latencyTicks = envInt('BENCH_LATENCY_TICKS', 2);
  const games = envInt('BENCH_GAMES', policy === 'groq' ? 3 : 10);
  const seeds = SEEDS.slice(0, Math.min(games, SEEDS.length));

  console.log(`▸ Dinoz bench — policy=${policy} games=${seeds.length} maxTicks=${maxTicks}` + (policy === 'groq' ? ' (real-time)' : ''));

  const results: GameMetrics[] = [];
  if (policy === 'groq') {
    const apiKey = process.env.GROQ_API_KEY;
    if (apiKey === undefined || apiKey.length === 0) {
      console.error('ERROR: BENCH_GROQ=1 requires GROQ_API_KEY. Put it in .env and retry.');
      process.exit(1);
    }
    const groq = new GroqPolicy(apiKey);
    for (const seed of seeds) {
      process.stdout.write(`  · seed ${seed} … `);
      const r = await simulateGroq({ seed, policy: groq, maxTicks });
      console.log(`${r.died ? 'died' : 'survived'} score=${r.score} calls=${r.planCount}`);
      results.push(r);
    }
  } else if (policy === 'heuristic') {
    for (const seed of seeds) results.push(simulateHeuristic({ seed, maxTicks }));
  } else {
    for (const seed of seeds) results.push(simulatePlanned({ seed, maxTicks, latencyTicks }));
  }

  printReport(policy, results);
  writeReport(policy, results);
}

function printReport(policy: string, results: readonly GameMetrics[]): void {
  const s = summarize(policy, results);
  console.log('\n── Per game ' + '─'.repeat(52));
  console.log('  seed     score  ticks  died  calls/obs  coverage  lead  p50ms');
  for (const g of results) {
    console.log(
      '  ' +
        String(g.seed).padEnd(8) +
        String(g.score).padStart(5) +
        String(g.survivedTicks).padStart(7) +
        (g.died ? '   yes' : '    no') +
        g.callsPerObstacle.toFixed(2).padStart(11) +
        (g.planCoverage * 100).toFixed(0).padStart(8) + '%' +
        g.meanLeadTicks.toFixed(1).padStart(6) +
        (g.latenciesMs.length ? Math.round(median(g.latenciesMs)) : 0).toString().padStart(7),
    );
  }
  console.log('── Summary ' + '─'.repeat(53));
  console.log(`  policy .............. ${s.policy}`);
  console.log(`  survival rate ....... ${(s.survivalRate * 100).toFixed(0)}%`);
  console.log(`  score  mean/median/max ${s.meanScore.toFixed(1)} / ${s.medianScore} / ${s.maxScore}`);
  console.log(`  survived ticks (mean) ${s.meanSurvivedTicks.toFixed(0)}`);
  console.log(`  model calls / obstacle ${s.meanCallsPerObstacle.toFixed(2)}`);
  console.log(`  plan coverage ....... ${(s.meanPlanCoverage * 100).toFixed(0)}%`);
  console.log(`  mean jump lead ...... ${s.meanLeadTicks.toFixed(1)} ticks`);
  console.log(`  latency p50 / p90 ... ${s.latencyP50.toFixed(0)} / ${s.latencyP90.toFixed(0)} ms`);
  console.log(`  tokens / obstacle ... ${s.meanTokensPerObstacle.toFixed(1)}`);
  console.log('─'.repeat(63));
}

function writeReport(policy: string, results: readonly GameMetrics[]): void {
  const dir = join(HERE, '..', 'reports');
  mkdirSync(dir, { recursive: true });
  // No Date in the engine, but a CLI report is allowed a wall-clock stamp.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(dir, `${policy}-${stamp}.json`);
  const report = { policy, generatedAt: new Date().toISOString(), summary: summarize(policy, results), games: results };
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\n✓ Report written: ${file}`);
}

function median(xs: readonly number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

void main();
