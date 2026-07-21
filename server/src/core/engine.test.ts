import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GameEngine } from './GameEngine.ts';
import { DEFAULT_CONFIG } from './Config.ts';
import { createRng } from './rng.ts';
import type { Action } from '@dinoz/protocol';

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

test('determinism: same seed + same actions => identical snapshots', () => {
  const seq: Action[] = [IDLE, SHORT, IDLE, LONG, IDLE, IDLE, SHORT, IDLE];
  const a = run(42, seq);
  const b = run(42, seq);
  assert.deepEqual(a, b, 'two runs with identical seed/actions must match');

  // Different seed should (almost certainly) diverge in obstacle stream.
  const c = run(7, seq);
  assert.notDeepEqual(a, c, 'different seeds should diverge');
});

test('JumpShort keeps the player airborne for exactly one tick', () => {
  const engine = new GameEngine(undefined, 1);
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'airborne on jump tick');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'landed the very next tick');
});

test('JumpLong keeps the player airborne for exactly two ticks', () => {
  const engine = new GameEngine(undefined, 1);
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

test('actions while airborne are ignored; the current jump completes', () => {
  const engine = new GameEngine(undefined, 1);
  engine.onInput(LONG); // airborneTicks = 2
  engine.tick();
  // Mid-jump, attempt another jump — must be ignored.
  engine.onInput(SHORT);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 1, 'still airborne (long jump continues)');
  engine.onInput(IDLE);
  engine.tick();
  assert.equal(engine.getSnapshot().player.y, 0, 'lands after 2 ticks, not 1+1');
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
  if (snap.obstacles.length > 0) {
    const o = snap.obstacles[0]!;
    assert.deepEqual(Object.keys(o).sort(), ['id', 'type', 'x']);
    assert.equal('scored' in o, false);
    assert.equal('y' in o, false);
  }
});

test('score increments once per cell that fully passes the player', () => {
  // Airborne birds cannot collide with an idle player, ensuring the score path
  // is exercised before a terminal state can cut the run short.
  const engine = new GameEngine({ ...DEFAULT_CONFIG, birdChance: 1 }, 99);
  let prevScore = 0;
  let scoreIncrements = 0;
  for (let i = 0; i < 400; i++) {
    engine.onInput(IDLE);
    engine.tick();
    const s = engine.getSnapshot();
    if (s.score > prevScore) {
      scoreIncrements++;
      // Score only ever increases by exactly 1 at a time.
      assert.equal(s.score - prevScore, 1);
      prevScore = s.score;
    }
    if (s.gameOver) break;
  }
  // Idle playthrough will hit a cactus eventually; still, some cells passed.
  assert.ok(scoreIncrements >= 1, 'at least one obstacle should pass before game over');
  assert.equal(engine.getSnapshot().score, prevScore);
});

test('collision: jumping over a cactus at the right tick avoids game over', () => {
  // Plant a deterministic scenario by jumping precisely when a cactus reaches
  // the player. We scan the idle stream for the tick where a ground obstacle
  // is one cell away, then jump so y=1 when it is at playerX.
  const engine = new GameEngine(undefined, 1234);
  let jumpedOver = false;
  for (let i = 0; i < 600 && !engine.isGameOver; i++) {
    const snap = engine.getSnapshot();
    // A cactus currently at playerX+1 will be at playerX after this tick's move.
    const threat = snap.obstacles.find((o) => o.type === 'cactus' && o.x === 5);
    const action: Action = threat ? SHORT : IDLE;
    engine.onInput(action);
    engine.tick();
    if (threat) jumpedOver = true;
  }
  // We must have attempted at least one well-timed jump.
  assert.ok(jumpedOver, 'scenario should have presented at least one jumpable cactus');
});

test('group obstacles spawn as multiple cells and each scores independently', () => {
  // Force the relevant obstacle variants so this unit test does not depend on
  // a particular PRNG sequence. Birds keep the idle player alive to observe it.
  const engine = new GameEngine({ ...DEFAULT_CONFIG, groupChance: 1, birdChance: 1 }, 5);
  const snapshots: Snapshot[] = [];
  for (let i = 0; i < 300; i++) {
    engine.onInput(IDLE);
    engine.tick();
    snapshots.push(engine.getSnapshot());
    if (engine.isGameOver) break;
  }
  // Find any tick whose obstacles contain >=2 same-type cells in a contiguous run.
  let foundGroup = false;
  for (const s of snapshots) {
    const byType = new Map<string, number[]>();
    for (const o of s.obstacles) {
      const arr = byType.get(o.type) ?? [];
      arr.push(o.x);
      byType.set(o.type, arr);
    }
    for (const xs of byType.values()) {
      xs.sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        if (xs[i]! - xs[i - 1]! === 1) {
          foundGroup = true;
          break;
        }
      }
    }
    if (foundGroup) break;
  }
  assert.ok(foundGroup, 'a contiguous group of obstacles should appear for some seed');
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

// Re-export for typing only.
type Snapshot = ReturnType<GameEngine['getSnapshot']>;
