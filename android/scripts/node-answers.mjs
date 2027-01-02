// One place's answers, in a process of its own: Node reads TZ and LC_ALL once, as it starts.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const [engine, pins, out, place, locale] = process.argv.slice(2);
const spoken = Intl.DateTimeFormat().resolvedOptions().locale;
if (spoken !== locale) throw new Error(`Node speaks ${spoken}, not ${locale}`);

const context = vm.createContext({
  crypto: { randomUUID },
  __native: {
    http: () => { throw new Error('no case sends a request'); },
    cancelHttp() {}, setTimer: () => 0, clearTimer() {},
    utf8Encode: (text) => new Uint8Array(Buffer.from(text)).buffer,
    utf8Decode: (bytes) => Buffer.from(bytes).toString('utf8'),
    accessToken: () => { throw new Error('no case asks for a token'); },
    phoneRead: () => '{"text":null}', phoneWrite: () => 'Not connected.', phoneRemove() {}, pending: () => 0, notify() {},
  },
});
vm.runInContext(readFileSync(engine, 'utf8'), context);
vm.runInContext(readFileSync(pins, 'utf8'), context);
const doors = context.HealthEngine;
doors.placeName('phone');

const answers = {};
const argument = (arg) => {
  if (arg === null || typeof arg !== 'object') return arg;
  if ('record' in arg) return readFileSync(join(out, 'records', `${arg.record}.json`), 'utf8');
  if ('answerOf' in arg) return answers[arg.answerOf].text ?? '';
  return new Uint8Array(arg.bytes).buffer;
};
for (const { id, door, args } of JSON.parse(readFileSync(join(out, 'cases.json'), 'utf8'))) {
  const values = args.map(argument);
  if (door === 'uploadSaveJson') values[6] = () => null;
  const answer = await doors[door](...values);
  let settled = null;
  if (answer.ok && answer.value === '') {
    await new Promise((done) => setTimeout(done, 0));
    settled = doors.settledJson();
  }
  answers[id] = answer.ok ? { text: settled ?? answer.value } : { failure: JSON.stringify(answer) };
}

const files = {};
for (const [id, answer] of Object.entries(answers)) {
  const [[kind, words]] = Object.entries(answer);
  files[id] = `${createHash('sha256').update(words).digest('hex').slice(0, 24)}.${kind}`;
  writeFileSync(join(out, 'answers', files[id]), words);
}
writeFileSync(join(out, `${place}.json`), JSON.stringify(files));
