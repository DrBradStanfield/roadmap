import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planMeasures } from './plan-measures';
import { QUESTION_CARDS, questionCardsFor } from './question-cards';
import approved from './__fixtures__/question-cards-approved.json';

// Read the original Swift initializers, including their shared strings and the joined blood pressure note.
// The pin was written once from this helper. Never regenerate it from the catalogue.
function swiftCards() {
  const source = readFileSync(join(__dirname, '../../../ios/HealthRoadmap/MyData/QuestionCard.swift'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '');
  const constants = new Map([...source.matchAll(/^private let (\w+) = (".*")$/gm)].map(([, name, value]) => [name, value]));
  function string(expression: string): string {
    return expression.split(' + ').map(part => JSON.parse(constants.get(part) ?? part)).join('');
  }
  return [...source.matchAll(/static let \w+ = QuestionCard\(\s+id: (".*"),\s+label: (".*"),\s+lead: (".*"),\s+sections: \[([\s\S]*?)\],\s+sources: \[([\s\S]*?)\]\)/g)]
    .map(([, id, label, lead, sections, sources]) => ({
      id: string(id), label: string(label), lead: string(lead),
      sections: [...sections.matchAll(/(bullets|steps)\((".*?"), (?:intro: (.*?), )?\[([\s\S]*?)\](?:, note: (.*))?\),/g)]
        .map(([, kind, heading, intro, list, note]) => ({
          heading: string(heading),
          blocks: [
            ...(intro ? [{ kind: 'paragraph', text: string(intro) }] : []),
            { kind, items: list.trim().split(/,\s*\n/).map(item => string(item.trim().replace(/,$/, ''))) },
            ...(note ? [{ kind: 'note', text: string(note) }] : []),
          ],
        })),
      sources: [...sources.matchAll(/Source\(label: (".*"), url: (".*")\),/g)]
        .map(([, name, url]) => ({ label: string(name), url: string(url) })),
    }));
}

describe('US-77 AC12 approved question cards', () => {
  const content = QUESTION_CARDS.map(({ topic: _topic, ...card }) => card);
  it('matches the Swift originals, including block kinds and source order', () => {
    expect(content).toStrictEqual(swiftCards());
  });

  it('preserves the approved text independently of the Swift reader', () => {
    expect(content).toStrictEqual(approved);
  });

  const now = new Date(2026, 11, 18);
  it.each([
    ['18', { birthYear: 2008, birthMonth: 12 }, false],
    ['17', { birthYear: 2009, birthMonth: 12 }, true],
    ['18 this year, month missing', { birthYear: 2008 }, true],
    ['unknown', {}, false],
  ] as const)('selects cards in display order for age %s', (_, birth, expectedMinor) => {
    const minor = planMeasures({ heightCm: 170, ...birth }, now).knownMinor;
    expect(Boolean(minor)).toBe(expectedMinor);
    const ids = (topic: Parameters<typeof questionCardsFor>[0]) => questionCardsFor(topic, { minor }).map(card => card.id);
    expect(ids('weight')).toEqual(expectedMinor ? ['protein'] : ['weight-sugar', 'protein']);
    expect(ids('bloodPressure')).toEqual(expectedMinor ? [] : ['blood-pressure']);
    expect(ids('cholesterol')).toEqual(expectedMinor ? [] : ['apob']);
  });
});
