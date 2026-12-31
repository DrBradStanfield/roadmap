/**
 * US-28 AC11: Fly stops a machine with SIGINT, then SIGTERM about 5 seconds
 * later. Either signal runs the server's one stop list, and it runs once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stopped = vi.hoisted(() => [] as string[]);
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./shopify.server', () => ({ addDocumentResponseHeaders: vi.fn() }));
vi.mock('./lib/chat-system-prompt.server', () => ({ chatDocs: vi.fn() }));
vi.mock('./lib/reminder-v2-cron.server', () => ({ stopReminderV2Cron: () => stopped.push('reminders') }));
vi.mock('./lib/trending-cron.server', () => ({ stopTrendingCron: () => stopped.push('trending') }));
vi.mock('./lib/discord-bot.server', () => ({ stopDiscordBot: () => stopped.push('discord') }));
vi.mock('./lib/youtube-bot.server', () => ({ stopYouTubeBot: () => stopped.push('youtube') }));
vi.mock('./lib/chat-purge-cron.server', () => ({ stopChatPurgeCron: () => stopped.push('purge') }));

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;
type Signal = (typeof SIGNALS)[number];
const ALL = ['discord', 'purge', 'reminders', 'trending', 'youtube'];
let before: Record<Signal, NodeJS.SignalsListener[]>;
const ours = (signal: Signal) => process.listeners(signal).filter((l) => !before[signal].includes(l as NodeJS.SignalsListener));
// Only the server's own listeners: the test runner may have some too.
const send = (signal: Signal) => ours(signal).forEach((l) => (l as NodeJS.SignalsListener)(signal, 0));

beforeEach(async () => {
  before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') };
  stopped.length = 0;
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('./entry.server');
  vi.useFakeTimers();
});
afterEach(() => {
  for (const signal of SIGNALS) for (const l of ours(signal)) process.off(signal, l as NodeJS.SignalsListener);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-28 AC11: one stop list for both stop signals', () => {
  it.each([['SIGINT', 'SIGTERM', 10_000], ['SIGTERM', 'SIGINT', 5_000]] as const)('%s stops every bot and job at once; a later %s stops nothing again; the exit comes %s ms after the first', (first, second, exitAt) => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    expect(stopped).toEqual([]);
    send(first);
    expect([...stopped].sort()).toEqual(ALL);
    vi.advanceTimersByTime(4_999);
    send(second);
    expect(stopped).toHaveLength(ALL.length);
    vi.advanceTimersByTime(exitAt - 5_000);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(exit.mock.calls).toEqual([[0]]);
    vi.advanceTimersByTime(60_000);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
