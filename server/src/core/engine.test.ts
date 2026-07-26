import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GameEngine } from './GameEngine.ts';
import { DEFAULT_CONFIG } from './Config.ts';
import { spawnGapRange } from './ObstacleSpawner.ts';
import { createRng } from './rng.ts';
import type { Action, Snapshot } from '@dinoz/protocol';

/** Run a deterministic sequence of actions through a fresh engine. */
function run(seed: number, actions: readonly Action[]): Snapshot[] {
  const engine = new GameEngine(undefined, seed);
  const snaps: Snapshot[] = [];
  for (const a of actions) {
    engine.onInput(a);
    engine.tick();
    snaps.push(engine.getSnapshot());
  }
  return snaps;
}

const IDLE: Action = { action: 'Idle' };
const SHORT: Action = { action: 'JumpShort' };
const LONG: Action = { action: 'JumpLong' };

/**
 * Tiny jump durations (short=1, long=2) so the mechanic tests read cleanly and
 * are independent of the production tuning in DEFAULT_CONFIG.
 */
const JUMP_CONFIG = { ...DEFAULT_CONFIG, shortJumpTicks: 1, longJumpTicks: 2 };

/**
 * Minimal survival policy for tests: long-jump when a ground obstacle is one
 * cell away (about to reach the player), otherwise idle. A long jump clears a
 * full group; the player is airborne on the tick the obstacle arrives at
 * playerX, so it survives indefinitely. Lets us exercise scoring realistically.
 */
function survive(snap: Snapshot, playerX = DEFAULT_CONFIG.playerX): Action {
  const threat = snap.obstacles.some((o) => o.x === playerX + 1);
  return threat ? LONG : IDLE;
}

test('determinism: same seed + same actions => identical snapshots', () => {
  // Long enough to spawn several obstacles (first spawn is ~minSpawnGap ticks).
  const seq: Action[] = Array.from({ length: 80 }, (_, i) =>
    i % 10 === 0 ? SHORT : IDLE,
  );
  const a = run(42, seq);
  const b = run(42, seq);
  assert.deepEqual(a, b, 'two runs with identical seed/actions must match');

  // Different seed should (almost certainly) diverge in obstacle stream.
  const c = run(7, seq);
  assert.notDeepEqual(a, c, 'different seeds should diverge');
});

test('JumpShort: airborne for exactly shortJumpTicks (a hop)', () => {
  const engine = new GameEngine(JUMP_CONFIG, 1); // short = 1
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'airborne on jump tick');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'landed the very next tick');
});

test('JumpLong: airborne for exactly longJumpTicks (a float)', () => {
  const engine = new GameEngine(JUMP_CONFIG, 1); // long = 2
  engine.onInput(LONG);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'airborne tick 1');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'still airborne tick 2');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'landed tick 3');
});

test('actions while airborne are ignored; the committed jump completes', () => {
  const engine = new GameEngine(JUMP_CONFIG, 1); // long = 2
  engine.onInput(LONG);
  engine.tick();
  // Mid-jump, attempt another jump — must be ignored.
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'still airborne (long jump continues)');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'lands after 2 ticks, not 1+1');
});

test('a fresh jump action from the ground always starts a jump', () => {
  // Edge-detection lives in the session (apply-once). At the ENGINE level, a
  // jump action while grounded simply jumps — so an agent re-sending JumpShort
  // after landing hops again immediately (no engine-enforced Idle between).
  // Use short=2 so "airborne" and "landed" are distinct ticks.
  const config = { ...JUMP_CONFIG, shortJumpTicks: 2 };
  const engine = new GameEngine(config, 1);
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'airborne tick 1');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'airborne tick 2 (committed)');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'landed');
  // Immediately jump again with no intervening Idle-release requirement.
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'hops again — no forced release at engine level');
});

test('a long jump extends a short hop in progress (hold to float)', () => {
  // short=2, long=4 so the extension is observable.
  const config = { ...JUMP_CONFIG, shortJumpTicks: 2, longJumpTicks: 4 };
  const engine = new GameEngine(config, 1);
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'short hop tick 1');
  // Upgrade to long while airborne → floats to the long duration (4 total).
  engine.onInput(LONG);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'tick 2');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'tick 3 (extended beyond short=2)');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'tick 4 (still airborne, long=4)');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'lands after the long duration');
});

test('snapshot is immutable and leaks no internal fields', () => {
  const engine = new GameEngine(undefined, 1);
  engine.onInput(IDLE);
  engine.tick();
  const snap = engine.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.player), true);
  assert.equal(Object.isFrozen(snap.obstacles), true);
  // No internal engine fields leaked:
  assert.equal('nextObstacleId' in snap, false);
  assert.equal('airborneTicks' in snap.player, false);
  assert.equal('jumpKind' in snap.player, false);
  if (snap.obstacles.length > 0) {
    const o = snap.obstacles[0]!;
    assert.deepEqual(Object.keys(o).sort(), ['id', 'type', 'x']);
    assert.equal('scored' in o, false);
  }
});

test('score increments once per cell that fully passes the player', () => {
  // Play with a survival policy so the run is not cut short on the first cactus.
  const engine = new GameEngine(undefined, 99);
  let prevScore = 0;
  let scoreIncrements = 0;
  for (let i = 0; i < 500; i++) {
    engine.onInput(survive(engine.getSnapshot()));
    engine.tick();
    const s = engine.getSnapshot();
    if (s.score > prevScore) {
      scoreIncrements++;
      assert.equal(s.score - prevScore, 1, 'score only ever rises by exactly 1');
      prevScore = s.score;
    }
    if (s.gameOver) break;
  }
  assert.ok(scoreIncrements >= 3, 'multiple obstacles should pass during a survived run');
});

test('a well-timed jump clears an obstacle; a survival policy never dies', () => {
  const engine = new GameEngine(undefined, 1234);
  for (let i = 0; i < 1000 && !engine.isGameOver; i++) {
    engine.onInput(survive(engine.getSnapshot()));
    engine.tick();
  }
  assert.equal(engine.isGameOver, false, 'survival policy should clear every obstacle');
  assert.ok(engine.getSnapshot().score > 0, 'and should have scored along the way');
});

test('an idle player eventually collides with a cactus (game over)', () => {
  const engine = new GameEngine(undefined, 7);
  let died = false;
  for (let i = 0; i < 300; i++) {
    engine.onInput(IDLE);
    engine.tick();
    if (engine.isGameOver) {
      died = true;
      break;
    }
  }
  assert.ok(died, 'standing still must lead to a collision');
});

test('group obstacles spawn as multiple contiguous cells', () => {
  // Force grouping; observe the group in early snapshots (before it reaches us).
  const engine = new GameEngine({ ...DEFAULT_CONFIG, groupChance: 1 }, 5);
  let foundGroup = false;
  for (let i = 0; i < 60 && !foundGroup; i++) {
    engine.onInput(IDLE);
    engine.tick();
    const xs = engine
      .getSnapshot()
      .obstacles.map((o) => o.x)
      .sort((a, b) => a - b);
    for (let k = 1; k < xs.length; k++) {
      if (xs[k]! - xs[k - 1]! === 1) foundGroup = true;
    }
  }
  assert.ok(foundGroup, 'a contiguous group of obstacles should appear');
});

test('groups are never wider than a long jump can clear', () => {
  const config = { ...DEFAULT_CONFIG, groupChance: 1, maxGroupSize: 5 };
  const engine = new GameEngine(config, 3);
  let maxRun = 0;
  for (let i = 0; i < 200; i++) {
    engine.onInput(survive(engine.getSnapshot()));
    engine.tick();
    const xs = engine
      .getSnapshot()
      .obstacles.map((o) => o.x)
      .sort((a, b) => a - b);
    let run = xs.length > 0 ? 1 : 0;
    let best = run;
    for (let k = 1; k < xs.length; k++) {
      run = xs[k]! - xs[k - 1]! === 1 ? run + 1 : 1;
      best = Math.max(best, run);
    }
    maxRun = Math.max(maxRun, best);
    if (engine.isGameOver) break;
  }
  assert.ok(maxRun <= config.shortJumpTicks, `group width ${maxRun} must be clearable`);
});

test('difficulty ramp: spawn-gap window shrinks with score but never below the floor', () => {
  const c = DEFAULT_CONFIG;
  const [min0, max0] = spawnGapRange(c, 0);
  assert.deepEqual([min0, max0], [c.minSpawnGap, c.maxSpawnGap], 'level 0 = base window');

  // Monotonic non-increasing as score climbs.
  let [prevMin, prevMax] = [min0, max0];
  for (let score = 0; score <= 120; score += c.rampScorePerLevel) {
    const [min, max] = spawnGapRange(c, score);
    assert.ok(min <= prevMin && max <= prevMax, `window must not widen at score ${score}`);
    assert.ok(min >= c.minGapFloor, `min ${min} must respect floor at score ${score}`);
    assert.ok(max >= min, `max ${max} must be >= min ${min} at score ${score}`);
    [prevMin, prevMax] = [min, max];
  }

  // Deep into the run everything clamps to the floor.
  const [minHi, maxHi] = spawnGapRange(c, 1000);
  assert.deepEqual([minHi, maxHi], [c.minGapFloor, c.minGapFloor], 'saturates at the floor');
});

test('difficulty ramp: obstacles get denser over a long survived run', () => {
  // Count spawns in an early window vs a late window; the ramp must produce more.
  const engine = new GameEngine(undefined, 1234);
  let earlySpawns = 0;
  let lateSpawns = 0;
  let maxId = 0;
  for (let i = 0; i < 2000 && !engine.isGameOver; i++) {
    engine.onInput(survive(engine.getSnapshot()));
    engine.tick();
    const snap = engine.getSnapshot();
    // New spawns = obstacles whose id we haven't seen (ids are monotonic).
    const topId = snap.obstacles.reduce((m, o) => Math.max(m, o.id), maxId);
    const spawnedThisTick = topId - maxId;
    maxId = topId;
    if (i < 500) earlySpawns += spawnedThisTick;
    if (i >= 1500) lateSpawns += spawnedThisTick;
  }
  assert.equal(engine.isGameOver, false, 'survival policy must clear the whole ramped run');
  assert.ok(engine.getSnapshot().score > 40, 'a 2000-tick run should climb deep into the ramp');
  assert.ok(lateSpawns > earlySpawns, `late window (${lateSpawns}) should out-spawn early (${earlySpawns})`);
});

test('difficulty ramp: survival holds at maximum density across seeds', () => {
  for (const seed of [1, 2, 7, 42, 99, 777]) {
    const engine = new GameEngine(undefined, seed);
    for (let i = 0; i < 2500 && !engine.isGameOver; i++) {
      engine.onInput(survive(engine.getSnapshot()));
      engine.tick();
    }
    assert.equal(engine.isGameOver, false, `survive policy must not die under the ramp (seed ${seed})`);
    assert.ok(engine.getSnapshot().score > 40, `seed ${seed} should reach high difficulty`);
  }
});

test('rng is deterministic and bounded', () => {
  const a = createRng(10);
  const b = createRng(10);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  for (const v of seqA) {
    assert.ok(v >= 0 && v < 1);
  }
  const r = createRng(3);
  assert.equal(r.int(5, 5), 5);
  assert.ok(r.int(1, 3) >= 1 && r.int(1, 3) <= 3);
});

test('reset restores a clean, deterministic state', () => {
  const engine = new GameEngine(undefined, 8);
  for (let i = 0; i < 50; i++) {
    engine.onInput(IDLE);
    engine.tick();
  }
  engine.reset(8);
  assert.equal(engine.tickCount, 0);
  assert.equal(engine.getSnapshot().score, 0);
  assert.equal(engine.isGameOver, false);
});
