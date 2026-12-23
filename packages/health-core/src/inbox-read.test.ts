import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inboxRead } from './inbox-read';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const never = () => new Promise<never>(() => {});
it.each([[false, 'timeout'], [true, 'dropped']] as const)('US-82 AC6 a time limit reached with hidden %s is %s', async (hidden, failure) => {
  const cancel = vi.fn();
  const { answer } = inboxRead({ current: () => true, timeoutMs: 1000, hidden: () => hidden }, never, cancel);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await answer).toEqual({ failure });
  expect(cancel).toHaveBeenCalledOnce();
});

it('US-82 AC6 settles once, before it cancels, and ignores what arrives later', async () => {
  let late!: (read: { failure: 'unreadable' }) => void;
  const seen: unknown[] = [];
  let current = true;
  const { answer, drop } = inboxRead({ current: () => current, timeoutMs: 1000, hidden: () => false },
    () => new Promise(resolve => { late = resolve; }), () => { seen.push('cancel'); late({ failure: 'unreadable' }); });
  void answer.then(read => seen.push(read));
  current = false;
  await vi.advanceTimersByTimeAsync(100);
  drop();
  expect(await answer).toEqual({ failure: 'dropped' });
  expect(seen).toEqual(['cancel', { failure: 'dropped' }]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(vi.getTimerCount()).toBe(0);
});

it('US-82 AC6 passes on an answer and a thrown error, and leaves no timer', async () => {
  const options = { current: () => true, timeoutMs: 1000, hidden: () => false };
  expect(await inboxRead(options, async () => ({ failure: 'unreadable' }), () => {}).answer).toEqual({ failure: 'unreadable' });
  await expect(inboxRead(options, async () => { throw Error('test'); }, () => {}).answer).rejects.toThrow('test');
  expect(vi.getTimerCount()).toBe(0);
});

it('US-82 AC6 swallows an error thrown after the read ended', async () => {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  let fail!: (error: Error) => void;
  const { answer, drop } = inboxRead({ current: () => true, timeoutMs: 1000, hidden: () => false }, () => new Promise((_, no) => { fail = no; }), () => fail(Error('test')));
  drop();
  expect(await answer).toEqual({ failure: 'dropped' });
  vi.useRealTimers();
  await new Promise(resolve => setTimeout(resolve, 10));
  process.off('unhandledRejection', unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
