// US-07 AC1l on the iPhone: "Not having it (agreed with my doctor)" through the engine's edit door, and beside the
// signed engines already released, which do not know the word. The newest engine of every bridge folder runs here.
import { readdirSync, readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildChatContextJson } from '../../packages/health-core/src/chat-context';
import { fileScreeningRows, screeningFieldName } from '../../packages/health-core/src/file-inputs';
import { migrateFile } from '../../packages/health-core/src/migrate';
import type { RoadmapFile, ScreeningTestId } from '../../packages/health-core/src/roadmap-file';
import { recordScreeningForms } from '../../packages/health-core/src/record-screening-form';
import { chatContextJson } from './app-doors';
import { applyEdit, newRecord } from './my-data';
import { phoneReminders } from './reminders';

const AGREED = 'agreed_not_having';
type Edit = Parameters<typeof applyEdit>[1];
const IDS = ['colorectal', 'breast', 'cervical', 'lung', 'dexa'] as const;
const METHOD: Record<(typeof IDS)[number], [string, string]> = {
  colorectal: ['colorectal_method', 'fit_annual'], breast: ['breast_frequency', 'annual'], cervical: ['cervical_method', 'hpv_every_5yr'],
  lung: ['lung_screening', 'annual_ldct'], dexa: ['dexa_screening', 'dexa_scan'],
};
const abnormal = (id: string) => (id === 'dexa' ? 'osteoporosis' : 'abnormal');
const NOW = '2026-12-23T12:00:00.000Z';
let second = 0;
const tick = () => new Date(Date.UTC(2026, 11, 10, 0, 0, second++)).toISOString();
const answer = (key: string, value: string): Edit => ({ kind: 'screening', key, value });
const apply = (file: RoadmapFile, ...edits: Edit[]) => edits.reduce((f, edit) => {
  const out = applyEdit(f, edit, tick());
  if (!out.ok) throw new Error(out.message);
  return out.file;
}, file);
const status = (file: RoadmapFile, id: string) => fileScreeningRows(file.screenings).find((r) => r.screeningKey === `${id}_followup_status`)?.value;

const tested = () => apply(newRecord(tick(), 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', birthYear: 1964, birthMonth: 1, height: 165 },
  answer('lung_smoking_history', 'former_smoker'), answer('lung_pack_years', '30'),
  ...IDS.flatMap((id) => [answer(METHOD[id][0], METHOD[id][1]), answer(`${id}_last_date`, '2026-10'), answer(`${id}_result`, abnormal(id))]));
const agree = (file: RoadmapFile, ids: readonly string[] = IDS) => apply(file, ...ids.map((id) => answer(`${id}_followup_status`, AGREED)));
const shown = (file: RoadmapFile, id: string) => recordScreeningForms(file, new Date(NOW)).screenings.flatMap((s) => s.groups).flatMap((g) => g.fields)
  .flatMap((f) => ('key' in f && f.key === `${id}_followup_status` && 'value' in f ? [f.value] : []))[0];
/** The follow-up card the chat server's plan holds, from what a phone's chat door sends. */
const chatSays = (sent: object, id: string) => (JSON.parse(buildChatContextJson(sent, undefined, { now: new Date(NOW) })!).currentSuggestions as Array<{ id: string; title: string }>)
  .filter((c) => c.id === `screening-${id}-followup`).map((c) => c.title.replace(/^Organize .*/, 'Organize').replace(/^.*: decided with your doctor$/, 'decided'));

describe('US-07 AC1l: the iPhone takes the answer, shows it, and asks again after a new write', () => {
  const test = (id: ScreeningTestId, date: string, result = abnormal(id)) => ({ screening: id, method: METHOD[id as keyof typeof METHOD][1], date, result });
  it.each(IDS)('%s', (id) => {
    const file = agree(tested());
    expect([status(file, id), shown(file, id)]).toEqual([AGREED, AGREED]);
    const edits: Array<[string, Edit]> = [
      ['the month', answer(`${id}_last_date`, '2026-11')], ['the result', answer(`${id}_result`, abnormal(id))], ['the method', answer(METHOD[id][0], METHOD[id][1])],
      ['a test added', { kind: 'screeningTest', ...test(id, '2026-12') }],
      ['the test corrected', { kind: 'screeningTestCorrect', id: null, ...test(id, '2026-09') }],
      ['the test removed', { kind: 'screeningTestRetract', screening: id, id: null }],
    ];
    for (const [what, edit] of edits) {
      const after = apply(file, edit);
      expect([status(after, id), shown(after, id) || undefined], what).toEqual([undefined, undefined]);
      if (what !== 'the test removed') expect(status(agree(after, [id]), id), `${what}, answered again`).toBe(AGREED);
    }
    const door = (f: RoadmapFile) => chatSays(JSON.parse(chatContextJson(JSON.stringify(f), NOW, 'phone')), id);
    expect([door(file), door(apply(file, answer(`${id}_result`, abnormal(id))))], 'its chat door').toEqual([['decided'], ['Organize']]);
    // October 2026 is the date to organize, January 2027 the check-in. Only a routine date is left.
    const due = phoneReminders(file, new Date(NOW)).upcoming.filter((r) => r.category === `screening_${id}`).map((r) => r.dueAt);
    expect(due).toEqual(id === 'dexa' ? [] : [id === 'cervical' ? '2031-10-01' : '2027-10-01']);
  });
});

type Doors = Record<'applyEditJson' | 'chatContextJson' | 'mergeJson' | 'screenJson', (...args: string[]) => unknown>;
const RELEASES = join(__dirname, '../engine-release');
const engines = readdirSync(RELEASES).filter((name) => name.startsWith('bridge-')).map((bridge) => {
  const manifest = readFileSync(join(RELEASES, bridge, 'manifest.json'), 'utf8');
  const code = readdirSync(join(RELEASES, bridge)).find((name) => name.endsWith('.js') && manifest.includes(name.replace('.js', '')))!;
  return [bridge, readFileSync(join(RELEASES, bridge, code), 'utf8')] as const;
});

describe('US-07 AC1l: a signed engine that does not know the word never makes a stale answer count', () => {
  it('at least one released engine does not know it', () => {
    expect(engines.filter(([, code]) => !code.includes(AGREED)).length).toBeGreaterThan(0);
  });

  it.each(engines)('%s', (_bridge, code) => {
    const context = vm.createContext({ crypto: webcrypto });
    vm.runInContext(code, context);
    const doors = (context as unknown as { HealthEngine: Doors }).HealthEngine;
    const open = (text: unknown): Record<string, unknown> => {
      const body = typeof text === 'string' ? JSON.parse(text) : text;
      return body?.ok === true && typeof body.value === 'string' ? JSON.parse(body.value) : body;
    };
    const load = (value: unknown) => migrateFile(typeof value === 'string' ? JSON.parse(value) : JSON.parse(JSON.stringify(value)), { deviceId: 'new', now: NOW });
    const old = (file: RoadmapFile, key: string, value: string) => {
      const out = open(doors.applyEditJson(JSON.stringify(file), JSON.stringify(answer(key, value)), tick(), 'old'));
      if (!out.record) throw new Error(JSON.stringify(out));
      return load(out.record);
    };
    const merged = (a: RoadmapFile, b: RoadmapFile) => load(open(doors.mergeJson(JSON.stringify(a), JSON.stringify(b), NOW, 'old')));
    const before = tested();
    const file = agree(before);
    expect(JSON.stringify(open(doors.screenJson(JSON.stringify(file), NOW, 'old')).plan)).not.toMatch(/screening up to date/i);
    const chat = (f: RoadmapFile, id: string) => chatSays(open(doors.chatContextJson(JSON.stringify(f), NOW, 'old')), id);
    for (const id of IDS) {
      const raw = (f: RoadmapFile) => f.screenings[screeningFieldName(`${id}_followup_status`)];
      const again = old(old(file, `${id}_result`, 'normal'), `${id}_result`, abnormal(id));
      expect(status(again, id), `${id}: normal, then abnormal`).toBeUndefined();
      if (!code.includes(AGREED)) expect(raw(again), `${id}: the old engine leaves the word in the file`).toBe(AGREED);
      // An engine that does not know the word sends it unchecked, so chat never takes it from there.
      expect([chat(again, id), chat(file, id)], `${id}: its chat door`).toEqual([['Organize'], [code.includes(AGREED) ? 'decided' : 'Organize']]);
      const away = old(file, `${id}_last_date`, '2026-11');
      expect(status(away, id), `${id}: the date moved`).toBeUndefined();
      expect(status(old(away, `${id}_last_date`, '2026-10'), id), `${id}: and moved back`).toBeUndefined();
      expect(status(old(file, 'endometrial_discussion', 'discussed'), id), `${id}: another answer`).toBe(AGREED);
      expect(status(agree(again, [id]), id), `${id}: answered again`).toBe(AGREED);
      const second = old(old(before, `${id}_result`, 'normal'), `${id}_result`, abnormal(id));
      expect([merged(second, file), merged(file, second)].map((f) => status(f, id)), `${id}: a new abnormal on the old phone`).toEqual([undefined, undefined]);
      for (const f of [merged(second, file), merged(file, second)]) expect(status(agree(f, [id]), id), `${id}: answered after that sync`).toBe(AGREED);
      // The old phone enters a test, then this one answers before the two sync.
      const unseen = old(before, `${id}_result`, abnormal(id));
      const early = agree(before, [id]);
      expect([merged(unseen, early), merged(early, unseen)].map((f) => status(f, id)), `${id}: an answer that never saw the old phone's test`).toEqual([undefined, undefined]);
      expect([merged(before, file), merged(file, before)].map((f) => status(f, id)), `${id}: an older copy`).toEqual([AGREED, AGREED]);
    }
  });
});
