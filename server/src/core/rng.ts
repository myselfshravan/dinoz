/**
 * Deterministic, seedable PRNG.
 *
 * All randomness in the engine flows through here. Given the same seed, this
 * produces the same sequence forever — which is what makes the whole engine
 * deterministic and replays/RL training reproducible.
 *
 * Implementation: mulberry32, a well-known fast 32-bit PRNG with good distribution.
 * No wall-clock time, no async, no I/O.
 */

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** True with probability `p` (0..1). */
  chance(p: number): boolean;
  /** Pick a uniform element from a non-empty array. */
  pick<T>(items: readonly T[]): T;
}

export function createRng(seed: number): Rng {
  // Mix the seed so small seed values still produce well-distributed streams.
  let a = seed >>> 0;
  if (a === 0) a = 0x9e3779b9;

  const next = (): number => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (max < min) throw new Error(`rng.int: max (${max}) < min (${min})`);
    return min + Math.floor(next() * (max - min + 1));
  };

  const chance = (p: number): boolean => next() < p;

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new Error('rng.pick: empty array');
    // noUncheckedIndexedAccess: guard ensures a defined element.
    const v = items[int(0, items.length - 1)];
    if (v === undefined) throw new Error('rng.pick: undefined element');
    return v;
  };

  return { next, int, chance, pick };
}
