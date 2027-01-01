import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { phone, recordWith } from '../../ios/engine/cloud.test-helpers';
import { InboxDropbox, swiftPort, type InboxEngine } from '../../ios/engine/inbox.test-helpers';

const host = readFileSync(join(__dirname, '../app/src/main/assets/engine-host.js'), 'utf8');
type Port = (request: string, bytes?: ArrayBuffer, done?: (answer: string) => void) => string;

it('US-83 AC42 keeps the synchronous Inbox port and releases each read callback', () => {
  const answers: string[] = [], calls: string[] = [];
  let port!: Port, callback = 0;
  let args: unknown[] = ['inboxStart'];
  const kotlin = {
    natives: () => [], take: () => args,
    answer(_: number, kind: string) { expect(kind).toBe('text'); },
    native(name: string, text: string, bytes: Int8Array | null, id: number | null) {
      expect(name).toBe('inbox');
      const { kind } = JSON.parse(text);
      calls.push(kind);
      if (kind === 'read') {
        expect(bytes).toBeInstanceOf(Int8Array);
        expect([...bytes!]).toEqual([-1, 1]);
        expect(typeof id).toBe('number');
        callback = id!;
      } else expect(id).toBeNull();
      return kind === 'load' ? '{"text":null}' : '{}';
    },
  };
  const doors = { inboxStart(value: Port) { port = value; return ''; }, inboxRunJson() {} };
  const bridge = runInNewContext(host + '\n__host', { HealthEngine: doors, __kotlin: kotlin, ArrayBuffer, Int8Array });
  bridge.call(1);
  for (const id of ['first', 'cancelled', 'last']) {
    expect(port('{"kind":"load"}')).toBe('{"text":null}');
    expect(port(JSON.stringify({ kind: 'read', id }), new Uint8Array([255, 1]).buffer, text => answers.push(text))).toBe('{}');
    if (id === 'cancelled') port(JSON.stringify({ kind: 'cancelRead', id }));
    args = [callback, id];
    bridge.callBack(2);
    bridge.callBack(3);
  }
  expect(answers).toEqual(['first', 'last']);
  expect(calls).toEqual(['load', 'read', 'load', 'read', 'cancelRead', 'load', 'read']);
});

it('US-83 AC42 the installed callback serves the real engine through review', async () => {
  const box = new InboxDropbox(), fake = swiftPort();
  box.put(await recordWith([], 'phone'));
  box.add(1);
  const session = await phone(box);
  const engine = session.engine as InboxEngine;
  let args: unknown[] = ['inboxStart'];
  const kotlin = {
    natives: () => [], take: () => args,
    answer(_: number, kind: string) { expect(kind).toBe('text'); },
    native(name: string, text: string, data: Int8Array | ArrayBuffer | null, id: number | null) {
      expect(name).toBe('inbox');
      const bytes = data instanceof Int8Array ? data.slice().buffer : data ?? undefined;
      return fake.port(text, bytes, id === null ? undefined : answer => {
        args = [id, answer];
        bridge.callBack(2);
      });
    },
  };
  const bridge = runInNewContext(host + '\n__host', { HealthEngine: session.doors, __kotlin: kotlin });
  bridge.call(1);
  await engine.cloudOpen('dropbox', 'phone', false, false);
  const ask = async (kind: string) => JSON.parse(await engine.inboxRunJson(JSON.stringify({ kind })));
  expect((await ask('enable')).view.line.command).toBe('show');
  expect(fake.state.reads).toEqual(['file 1']);
  const review = (await ask('show')).review;
  const [file] = JSON.parse(review.state).files;
  expect(fake.state.originals.get(file.id)).toBe('file 1');
});
