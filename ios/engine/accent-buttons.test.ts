import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const app = fileURLToPath(new URL('../HealthRoadmap', import.meta.url));
const count = (text: string, part: string) => text.split(part).length - 1;

it('US-25 AC17c: every green button sets its label colour, so dark mode shows dark text', () => {
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.swift'));
  const buttons = files.map((file) => {
    const text = readFileSync(join(app, file), 'utf8');
    return { file, green: count(text, '.buttonStyle(.borderedProminent)'), coloured: count(text, '.onAccentLabel()') };
  }).filter(({ green }) => green > 0);
  expect(buttons.length).toBeGreaterThan(2);
  expect(buttons.filter(({ green, coloured }) => green !== coloured)).toEqual([]);
});
