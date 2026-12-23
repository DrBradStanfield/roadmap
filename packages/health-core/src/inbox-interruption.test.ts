import { expect, it } from 'vitest';
import { cases, device } from './inbox.test-helpers';
import { book } from './cloud-inbox.test-helpers';

it.each(cases.interruptions.flatMap(action => cases.steps.map(row => ({ action, ...row }))))(
  'US-82 AC1, AC5–8 $action at $step', async ({ action, step, phase, reads }) => {
    const d = device();
    let s = d.session();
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
      await s.run('save');
    }
    expect(cut, d.trace.join(',')).toBeGreaterThan(0);
    expect(d.trace.slice(cut)).toEqual([]);
    expect(s.snapshot.phase).toBe('stopped');
    expect(s.review).toBeNull();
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
