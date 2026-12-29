/** US-11 AC7a on the iPhone's engine: every door that saves, called while an erase reads the cloud. */
import { expect, it } from 'vitest';
import { add, days, FakeDropbox, NOW, phone, recordWith, relaunch } from './cloud.test-helpers';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it.each(['the erase stops short', 'the app closes'])('sends nothing while an erase reads the cloud, and the edit reaches it once: %s', async (end) => {
  const dropbox = new FakeDropbox();
  dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, state } = await phone(dropbox);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false)) as { erase: string };
  dropbox.uploadsWork = false;
  engine.cloudEdit(add('2026-10-02'), erase, 'si', NOW);
  expect(await engine.cloudFlush()).toBe('failed');
  dropbox.uploadsWork = true;
  const before = dropbox.uploads;
  dropbox.delayFor = (url) => (url.endsWith('/files/download') ? 400 : 0);
  const erasing = engine.cloudErase(null, NOW, () => '');
  await wait(20); // its read is out
  engine.cloudVisible();
  engine.cloudOnline();
  expect(await engine.cloudFlush()).toBe('failed');
  void engine.cloudRefresh().catch(() => {});
  engine.cloudHidden();
  await wait(50);
  expect(dropbox.uploads).toBe(before);
  expect([days(JSON.parse(state.phoneText!)), state.pending]).toEqual([['2026-10-01', '2026-10-02'], true]);
  if (end === 'the app closes') {
    const next = await relaunch(new Proxy(dropbox, { get: (at, key) => (key === 'delayFor' ? undefined : Reflect.get(at, key)) }), { ...state });
    await next.engine.cloudOpen('dropbox', 'ios-1', false, false);
    expect(await next.engine.cloudFlush()).toBe('saved');
    dropbox.online = false;
  } else {
    dropbox.online = false;
    expect(JSON.parse(await erasing)).toMatchObject({ success: false, reason: 'unreachable' });
    dropbox.online = true;
    await wait(1000);
  }
  expect([dropbox.uploads, days(dropbox.record)]).toEqual([before + 1, ['2026-10-01', '2026-10-02']]);
  await erasing;
});
