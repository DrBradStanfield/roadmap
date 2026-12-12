// How a test shows that work grows linearly with its input, on any machine (docs/gotchas.md, 2026-12-13).
// It times growth, not speed: an absolute budget measures the machine as much as the code. One wide step
// (16x by default: linear grows about 16x, quadratic about 256x) against a limit at their geometric mean
// (64), so each side has 4x of room. The small input runs once, untimed, as a warm-up (the first call
// compiles patterns and code; the large one is not, so a regression pays for no large run before the checks),
// then the two are timed in turn, seven rounds, and each keeps its fastest: a slow spell
// on a shared runner slows both, and noise, which only adds time, drops out. Under a millisecond a reading
// is timer noise, so the smaller time counts as at least that. Size the small input so it takes a few
// milliseconds, or a quadratic large run can stay under the limit. LINEAR_GROWTH_LOG=1 prints each reading.
import { expect } from 'vitest';

const ROUNDS = 7;
const FLOOR_MS = 1; // below this a timer reading is noise, not a cost
const HANG_MS = 10_000; // last-resort backstop, whatever the machine
const SLOW_MS = 1_000; // a large run this slow, far past the limit after two rounds, ends the rounds early

const timed = async <T>(run: (input: T) => unknown, input: T): Promise<number> => {
  const start = performance.now();
  const out = run(input);
  if (out instanceof Promise) await out;
  return performance.now() - start;
};

/**
 * The fastest of ROUNDS timed runs of each of two inputs, taken in turn after a warm-up of the first, and their
 * ratio (`slow` over `fast`, the fast time floored at FLOOR_MS). When the slow input is already far past
 * `limit` after two rounds, the rounds stop, so a regression fails on its ratio, not on the test's timeout.
 */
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

/** Expects `run` on `build(size * step)` to take under step^1.5 times as long as on `build(size)`. */
export async function expectLinearGrowth<T>(name: string, size: number, build: (n: number) => T | Promise<T>,
  run: (input: T) => unknown, step = 16) {
  const limit = Math.sqrt(step ** 3); // geometric mean of linear (step) and quadratic (step squared)
  const inputs = [await build(size), await build(size * step)] as const;
  const ratio = await fastestInTurn(name, inputs, run, limit);
  expect(ratio, `${name}: growth from ${size} to ${size * step}`).toBeLessThan(limit);
}
