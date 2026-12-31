import { describe, expect, it } from 'vitest';
import { appAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { buildRecordScreen } from '../../packages/health-core/src/record-screen';
import { documentShelf } from './documents';
import { applyEdit, newRecord, readView, idOf } from './my-data';
import { screenJson } from './entry';
import { type Engine, FakeDropbox, phone, recordWith } from './cloud.test-helpers';

const NOW = '2026-10-21T08:00:00.000Z';
type Shown = { id: string; alcoholQuestion?: unknown };
type Card = { suggestions: Shown[] };

// 175 cm and 100 kg.
function record(...edits: object[]): string {
  let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland') as RoadmapFile;
  for (const edit of [{ kind: 'profile', sex: 'male', birthYear: 1970, height: 175 }, { kind: 'add', metric: 'weight', value: 100, day: '2026-10-20' }, ...edits]) {
    const outcome = applyEdit(file, edit as never, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    file = outcome.file;
  }
  return JSON.stringify(file);
}

const plan = (text: string, isUS = false) => JSON.parse((screenJson as (...a: unknown[]) => string)(text, NOW, 'phone', '{}', isUS)).plan;
const shown = (cards: Card[]) => cards.flatMap((c) => c.suggestions);

describe('screenJson: the alcohol question\'s words (US-60 AC7)', () => {
  it.each([
    ['unanswered', [], undefined],
    ['a drinker', [{ kind: 'alcohol', alcohol: 'drinks' }], 'drinks' as const],
  ])('%s: the reduce-alcohol suggestion carries the shared words in the sections and the topics', (_, edits, answer) => {
    const { sections, topics } = plan(record(...edits));
    for (const suggestions of [shown(sections.flatMap((s: { cards: Card[] }) => s.cards)), shown(topics.sections.flatMap((s: { cards: Card[] }) => s.cards))]) {
      expect(suggestions.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toEqual(appAlcoholQuestion(answer, false));
      expect(suggestions.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toMatchObject({ title: answer ? 'Do you still drink alcohol?' : 'Do you drink alcohol?' });
      expect(suggestions.filter((s) => s.alcoholQuestion).map((s) => s.id)).toEqual(['reduce-alcohol']);
    }
  });

  it('a US storefront\'s sections carry them too, with no US-61 overlay beside them (US-80)', () => {
    const { sections, usProducts } = plan(record(), true);
    expect(usProducts).toBeUndefined();
    const drawn = shown(sections.flatMap((s: { cards: Card[] }) => s.cards));
    expect(drawn.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toEqual(appAlcoholQuestion(undefined, false));
  });

  it('names About you alone only when the app asks for the layout (US-83 AC5)', () => {
    const message = (...more: unknown[]) => shown(JSON.parse((screenJson as (...a: unknown[]) => string)(record(), NOW, 'phone', '{}', ...more)).plan.sections
      .flatMap((s: { cards: Card[] }) => s.cards)).find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion;
    expect(message(false, undefined, true)).toEqual(appAlcoholQuestion(undefined, false, true));
    expect(message(false, undefined, false)).toEqual(appAlcoholQuestion(undefined, false));
  });

  it('says the answer follows the plan to every device only while a cloud record is open in the engine', async () => {
    const dropbox = new FakeDropbox();
    dropbox.put(await recordWith(['2026-10-01'], 'web'));
    const engine = (await phone(dropbox)).engine as Engine & { screenJson(record: string, now: string, device: string, units: string): string };
    const message = () => shown(JSON.parse(engine.screenJson(record(), NOW, 'phone', '{}')).plan.sections.flatMap((s: { cards: Card[] }) => s.cards))
      .find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion as { message: string };
    const phoneOnly = 'Your answer is kept in your record. You can change it in Settings, under About you.';
    expect(message()).toMatchObject({ message: phoneOnly });
    await engine.cloudOpen('dropbox', 'ios-1', false, false);
    expect(message()).toMatchObject({ message: 'Your answer is kept in your record, so your plan follows it on every device. You can change it in Settings, under About you.' });
    const direct = buildRecordScreen(readView(record(), NOW, 'phone'), NOW, {}, {
      idOf, documentShelf, alcoholQuestion: appAlcoholQuestion(undefined, true),
    });
    if (!('sections' in direct.plan)) throw new Error('Expected a plan');
    const alcohol = shown(direct.plan.sections.flatMap(section => section.cards)).find(s => s.id === 'reduce-alcohol');
    expect(alcohol?.alcoholQuestion).toEqual(message());
    await engine.cloudClose(false);
    expect(message()).toMatchObject({ message: phoneOnly });
  });

  it('a non-drinker has no card, so no words', () => {
    const { sections } = plan(record({ kind: 'alcohol', alcohol: 'none' }));
    expect(shown(sections.flatMap((s: { cards: Card[] }) => s.cards)).some((s) => s.alcoholQuestion)).toBe(false);
  });
});
