// US-25 AC60. WRITE_OPTIONAL_ANSWERS=1 rewrites the synthetic captures.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { contractSchema, generatedFiles } from './contract-swift';
import type { WireType } from './contract-json';
import { OPTIONAL_DOORS } from './contract-optional-doors';

type Typed = { [K in keyof typeof OPTIONAL_DOORS]: typeof OPTIONAL_DOORS[K] extends { result: unknown } ? K : never }[keyof typeof OPTIONAL_DOORS];

export function capture(door: Typed, answers: Record<string, unknown>) {
  const name = door.slice(0, -4);
  const swift = name[0].toUpperCase() + name.slice(1);
  const file = name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + '-answers.json';
  const path = join(__dirname, '__fixtures__', file);
  const text = JSON.stringify({ about: door + ' synthetic answers', answers }, null, 2) + '\n';
  if (process.env.WRITE_OPTIONAL_ANSWERS) writeFileSync(path, text);
  const schema = contractSchema();
  expect(schema.bridge).toBe('7f19eeb6cad4bb11');
  expect(schema.doors[door].optionalDoor).toBe(true);
  expect(Object.values(generatedFiles()).join('\n')).toContain('static func read' + swift + 'Json(');
  const parsed = Object.values(answers).map((answer) => OPTIONAL_DOORS[door].result.parse(answer));
  // A field can be absent in one row, but each declared field must occur in at least one.
  function covered(type: WireType, values: unknown[], at: string) {
    const present = values.filter((v) => v != null);
    expect(present.length, at).toBeGreaterThan(0);
    if (type.type === 'array') covered(type.items!, present.flat(), at + '[]');
    if (!type.ref) return;
    const shape = schema.types[type.ref];
    if (shape.type === 'object') for (const field of shape.fields) {
      covered(field, present.map((v) => (v as Record<string, unknown>)[field.name]), at + '.' + field.name);
    }
  }
  covered(schema.doors[door].result!, parsed, door);
  expect(readFileSync(path, 'utf8')).toBe(text);
  const test = readFileSync(join(__dirname, '../HealthRoadmapTests', swift + 'AnswersTests.swift'), 'utf8');
  expect(test.match(/tableSHA256 = "(\w+)"/)?.[1]).toBe(createHash('sha256').update(text).digest('hex'));
}
