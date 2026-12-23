// Size the small input to take a few milliseconds, or a quadratic run can stay under the limit.
import { expect } from 'vitest';

const ROUNDS = 7;
const FLOOR_MS = 1;
const HANG_MS = 10_000;
const SLOW_MS = 1_000;

const timed = async <T>(run: (input: T) => unknown, input: T): Promise<number> => {
  const start = performance.now();
  const out = run(input);
  if (out instanceof Promise) await out;
  return performance.now() - start;
};

// limit is the slow-to-fast time ratio threshold. Use the best time for each, with fast floored at FLOOR_MS.
export async function fastestInTurn<T>(name: string, [fast, slow]: readonly [T, T], run: (input: T) => unknown, limit: number) {
  await timed(run, fast);
  let bestFast = Infinity;
  let bestSlow = Infinity;
  for (let round = 0; round < ROUNDS; round += 1) {
    bestFast = Math.min(bestFast, await timed(run, fast));
    bestSlow = Math.min(bestSlow, await timed(run, slow));
    expect(bestSlow, `${name}: the larger run`).toBeLessThan(HANG_MS);
    if (round >= 1 && bestSlow > SLOW_MS && bestSlow / Math.max(bestFast, FLOOR_MS) > 2 * limit) break;
  }
  const ratio = bestSlow / Math.max(bestFast, FLOOR_MS);
  if (process.env.LINEAR_GROWTH_LOG) console.log(`${name}: ${bestFast.toFixed(2)} ms, ${bestSlow.toFixed(2)} ms, ratio ${ratio.toFixed(2)}`);
  return ratio;
}

export async function expectLinearGrowth<T>(name: string, size: number, build: (n: number) => T | Promise<T>,
  run: (input: T) => unknown, step = 16) {
  const limit = Math.sqrt(step ** 3);
  const inputs = [await build(size), await build(size * step)] as const;
  const ratio = await fastestInTurn(name, inputs, run, limit);
  expect(ratio, `${name}: growth from ${size} to ${size * step}`).toBeLessThan(limit);
}
