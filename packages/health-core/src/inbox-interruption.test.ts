import { expect, it } from 'vitest';
import { cases, device } from './inbox.test-helpers';
import { book } from './cloud-inbox.test-helpers';

it.each(cases.interruptions.flatMap(action => cases.steps.map(row => ({ action, ...row }))))(
  'US-82 AC1, AC5–8 $action at $step', async ({ action, step, phase, reads }) => {
    const d = device();
    let s = d.session();
    await s.run('open');
    let cut = -1;
    let disk: unknown;
    d.hook = name => {
      if (name !== step || cut !== -1) return;
      cut = d.trace.length;
      disk = d.ledger;
      if (action === 'account') d.account = 'another';
      else if (action === 'erase') d.record = { ...d.record, meta: { ...d.record.meta, eraseEpoch: 1 } };
      else s.end();
    };
    d.pages = true;
    await s.run('enable');
    if (cut === -1) {
      s = d.session();
      d.pages = false;
      d.count = 1;
      await s.run('open');
      await s.run('show');
    }
    expect(cut, d.trace.join(',')).toBeGreaterThan(0);
    expect(d.trace.slice(cut)).toEqual([]);
    expect(s.snapshot.phase).toBe('stopped');
    expect(d.review).toBeNull();
    expect(d.ledger).toBeNull();
    if (action !== 'reopen') return;
    d.ledger = disk;
    d.count = 1;
    d.pages = false;
    const next = d.session();
    await next.run('open');
    expect(next.snapshot.phase).toBe(phase);
    expect(d.sent).toHaveLength(reads);
    if (['firstPage','nextPage','listed'].includes(step)) expect(book(next.snapshot).entries[0].status).toBe('backlog');
  });

it.each(['cut', 'dropped', 'timeout', 'throw'] as const)('US-82 AC6 three reads end with %s', async failure => {
  const d = device(), first = d.session();
  await first.run('open');
  await first.run('enable');
  d.count = 1;
  const read = d.io.read;
  for (let i = 0; i < 3; i++) {
    const session = d.session();
    const live = d.io.live;
    d.io.read = async () => {
      if (failure === 'cut') d.io.live = () => null;
      if (failure === 'throw') throw Error();
      return { failure: failure === 'cut' ? 'dropped' : failure };
    };
    await session.run('open');
    d.io.live = live;
    if (failure === 'timeout' && i === 2) expect(session.snapshot).toMatchObject({ phase: 'notice', reason: 'unreadable' });
    else expect(session.snapshot.phase).not.toBe('notice');
  }
  d.io.read = read;
  const clean = d.session();
  await clean.run('open');
  expect(clean.snapshot.phase).toBe(failure === 'timeout' ? 'notice' : 'waiting');
});
