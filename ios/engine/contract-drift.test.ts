import { readCode } from '../../tests/source-code.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as entry from './entry';
import { CONVERSION, DOORS, EDIT_OUTCOME, FAILURE } from './contract';
import { answered } from './bundle.test-helpers';
import { contractHash, generatedFiles } from './contract-swift';

const ios = join(__dirname, '..');
const read = (path: string) => readFileSync(join(ios, path), 'utf8');

function swiftFiles(dir: string): string[] {
  return readdirSync(join(ios, dir), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.swift')).map((path) => join(dir, path));
}

describe('US-25 AC18c: the generated files match the contract (I-2 step 3)', () => {
  it('every generated file is checked in byte for byte', () => {
    for (const [path, text] of Object.entries(generatedFiles())) expect(read(path), path).toBe(text);
    expect(swiftFiles('HealthRoadmap/Engine/Generated').sort(), 'no file the generator stopped writing')
      .toEqual(Object.keys(generatedFiles()).filter(path => path.endsWith('.swift')).sort());
  });

  it('only EngineContract.swift carries the contract\'s hash, so one contract change leaves the other files alone', () => {
    const hash = contractHash();
    const holders = Object.entries(generatedFiles()).filter(([path, text]) => path.endsWith('.swift') && text.includes(hash));
    expect(holders.map(([path]) => path.split('/').pop())).toEqual(['EngineContract.swift']);
    expect(readCode(join(ios, 'HealthRoadmap/Engine/Generated/EngineContract.swift'))).toContain(`static let contractHash = "${hash}"`);
  });

  const named = new RegExp(`"(?:${Object.keys(DOORS).join('|')})"`);

  it('hand-written app code reaches a door only through its generated method', () => {
    const offenders = swiftFiles('HealthRoadmap')
      .filter((path) => !path.startsWith(join('HealthRoadmap', 'Engine', 'Generated')))
      .flatMap((path) => readCode(join(ios, path)).split('\n').filter((line) => named.test(line)).map((line) => `${relative(ios, join(ios, path))}: ${line.trim()}`));
    expect(offenders).toEqual([]);
  });

  it('the check catches a door named outside its generated method', () => {
    expect(named.test('let json = try call("planJson", [record])')).toBe(true);
    expect(named.test('let door = "chatDeleteJson"')).toBe(true);
    expect(named.test('try doorPlanJson(recordJson: record, nowIso: now, deviceId: id, unitsJson: units)')).toBe(false);
  });

  // Swift requires an explicit return for a multi-statement method that returns a value.
  it('every generated door method with argument lines returns its answer', () => {
    // US-83 AC5: door methods also live beside their answer types.
    const methods = swiftFiles('HealthRoadmap/Engine/Generated')
      .flatMap(path => readCode(join(ios, path)).split('\n    func door').slice(1));
    expect(methods.length).toBeGreaterThan(Object.keys(DOORS).length - 1);
    for (const method of methods) {
      const body = method.slice(method.indexOf('{\n') + 2, method.indexOf('\n    }')).split('\n');
      if (body.length > 1) expect(body.at(-1)!.trim().startsWith('return '), method.slice(0, 40)).toBe(true);
    }
  });
});

describe('US-25 AC18c: a typed answer holds its contract shape (I-2 step 3)', () => {
  const NOW = '2026-10-21T08:00:00.000Z';
  it('applyEditJson and cloudEdit answer an EditOutcome or the failure; convertJson a UnitConversion', () => {
    const record = entry.newRecordJson(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    const saved = JSON.parse(entry.applyEditJson(record, JSON.stringify({ kind: 'add', metric: 'weight', value: 80, day: '2026-10-20' }), NOW, 'phone'));
    expect(EDIT_OUTCOME.parse(saved)).toMatchObject({ ok: true });
    const refused = answered('applyEditJson', record, JSON.stringify({ kind: 'add', metric: 'systolic_bp', value: 400, day: '2026-10-20' }), NOW, 'phone');
    expect(FAILURE.parse(refused)).toMatchObject({ kind: 'refused', reason: 'out-of-range' });
    expect(FAILURE.parse(answered('cloudEdit', '{"kind":"units","unitSystem":"si"}', 'e', 'si', NOW))).toMatchObject({ kind: 'refused', reason: 'not-open' });
    expect(CONVERSION.parse(JSON.parse(entry.convertJson('height', 178, 'si', 'conventional')))).toMatchObject({ feetInches: { feet: 5, inches: 10 } });
    expect(CONVERSION.parse(JSON.parse(entry.convertJson('weight', 80, 'si', 'conventional')))).toMatchObject({ feetInches: null });
  });
});

it('US-25 AC94 reads an absent words door through the optional guard and every label as optional', () => {
  const swift = read('HealthRoadmap/Engine/Generated/EnginePhoneWords.swift');
  expect(swift).toContain('try optionalCall("phoneWordsJson", [])');
  const fields = swift.split('\n').filter(line => line.startsWith('    let '));
  expect(fields.length).toBeGreaterThan(0);
  expect(fields.filter(line => !line.endsWith('?'))).toEqual([]);
});
