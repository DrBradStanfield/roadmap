// US-25 AC59: uploadViewJson's typed answer. The optional door's declared type (contract-upload-view.ts)
// reads what the engine sends in every phase, the bridge id stays, and the generated Swift and Kotlin
// readers carry it. The engine's answers, captured here, are the table UploadViewAnswersTests.swift
// decodes: `WRITE_UPLOAD_VIEWS=1 npx vitest run ios/engine/upload-view-answers.test.ts` rewrites it.
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answeredText } from './bundle.test-helpers';
import { UPLOAD_VIEW } from './contract-upload-view';
import { bridgeId, contractSchema, engineContractSwift, engineDoorsSwift, engineOptionalAnswersSwift } from './contract-swift';

const NOW = '2026-10-21T08:00:00.000Z';
const TABLE = join(__dirname, '__fixtures__/upload-view-answers.json');
const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');

// Synthetic files, as bridge.test.ts's frozen upload answers: one of each kind of section and row.
const v = (metric: string, x: number, confidence = 'high', more = {}) => ({ metric, valueSI: x, displayValue: x, displayUnit: 'mmol/L', displaySystem: 'si', confidence, ...more });
const lab = (reportDate: string | null, values: unknown[], more = {}) => ({ classification: 'lab_report', reportDate, values, additionalValues: [], unrecognized: [], document: null, ...more });
const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: { classification: 'clinic_letter', title: 'Letter', documentDate: '2026-01-01', contentMarkdown: 'x', metadata: {} } };
const NO = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
const f = (id: string, status: unknown, more = {}) => ({ id, name: `${id}.pdf`, bytes: 1, hash: `h-${id}`, pages: { count: 1, truncated: false }, status, ...more });
const files = [
  f('lab', { s: 'read', extraction: lab('2026-10-01', [v('ldl', 3.1), v('hdl', 1.2, 'low')], { refusedValues: [{ metric: 'creatinine', value: 90, unit: '', reason: 'No unit printed.' }] }), choices: NO }),
  f('undated', { s: 'read', extraction: lab(null, [v('ldl', 3.2)]), choices: NO }),
  f('letter', { s: 'read', extraction: letter, choices: NO }),
  f('bad', { s: 'failed', reason: 'network', attempt: 1 }),
  f('go', { s: 'sending', attempt: 1 }, { zip: 'z.zip' }),
];
const pick = { platform: 'phone', run: 1, started: NOW, firstRead: NOW, files };
const settled = files.filter((file) => file.id !== 'go');
/** One state per phase the view draws, the web-only undated-previous section included in `open`. */
const STATES: Record<string, unknown> = {
  choosing: { phase: 'choosing', platform: 'phone', run: 0 },
  consent: { ...pick, phase: 'consent', files: [f('lab', { s: 'waiting' })] },
  open: { ...pick, phase: 'open', files: [...files, f('prev', { s: 'read', extraction: lab('2026-10-02', [v('ldl', 3.3, 'high', { recordedAt: 'undated', printedMonth: '2025-05' })]), choices: NO })] },
  saving: { ...pick, phase: 'saving', files: settled, attempt: 1 },
  saveFailed: { ...pick, phase: 'saveFailed', files: settled, attempt: 1, message: 'Could not save.' },
  done: { ...pick, phase: 'done', files: settled, outcome: { values: 2, documents: 1, archived: 1, unstored: 1, skippedValues: 1 } },
  failed: { ...pick, phase: 'failed', files: settled, refused: 'dailyLimit' },
};
const answers = Object.fromEntries(Object.entries(STATES).map(([phase, state]) =>
  [phase, JSON.parse(answeredText('uploadViewJson', JSON.stringify(state), '', NOW, true, 'phone')) as Record<string, unknown>]));

describe('US-25 AC59: uploadViewJson answers a typed UploadView, the bridge id unchanged', () => {
  it('the engine\'s answer in every phase reads as the declared type', () => {
    const listed = ['undated', 'unsure', 'failed', 'notSaved'];
    for (const [phase, answer] of Object.entries(answers)) {
      expect(answer.phase, phase).toBe(phase);
      // A kind the open union does not list reads as unknown in the apps; Zod's union is closed, so it is set aside here.
      const sections = (answer.sections as Array<{ kind: string }>).filter((s) => listed.includes(s.kind));
      expect(() => UPLOAD_VIEW.parse({ ...answer, sections }), phase).not.toThrow();
    }
    // The one kind the phone does not draw is in a real answer, so the Swift test reads it as unknown.
    expect((answers.open.sections as Array<{ kind: string }>).map((s) => s.kind).filter((kind) => !listed.includes(kind))).toEqual(['undatedPrevious']);
  });

  it('the captured answers are the engine\'s, and the Swift table test pins their SHA-256', () => {
    const text = JSON.stringify({ about: 'uploadViewJson\'s answers by phase (ios/engine/upload-view-answers.test.ts), synthetic files.', answers }, null, 2) + '\n';
    if (process.env.WRITE_UPLOAD_VIEWS) writeFileSync(TABLE, text);
    expect(readFileSync(TABLE, 'utf8'), 'the engine\'s view changed: WRITE_UPLOAD_VIEWS=1 rewrites the table').toBe(text);
    const hash = createHash('sha256').update(text).digest('hex');
    const swift = readCode(join(__dirname, '../HealthRoadmapTests/UploadViewAnswersTests.swift'));
    expect(swift.match(/tableSHA256 = "(\w+)"/)?.[1], 'update tableSHA256 in UploadViewAnswersTests.swift').toBe(hash);
  });

  it('the type is the optional door\'s alone: neither hashed file names it, and the bridge id is 7f19eeb6cad4bb11', () => {
    expect(bridgeId()).toBe('7f19eeb6cad4bb11');
    expect(read('bridge-contract.json')).not.toContain('UploadView');
    expect(Object.keys(JSON.parse(read('bridge-optional.json')).optionalFields)).toEqual(['EditOutcome', 'EngineFailure', 'HealthRecordCounts']);
    expect(contractSchema().doors.uploadViewJson).toMatchObject({ optionalDoor: true, result: { type: 'ref', ref: 'UploadView' } });
  });

  it('Swift: the door keeps its text and gains a reader; an open union reads an unknown case; nested unions decode', () => {
    const doors = engineDoorsSwift();
    expect(doors).toContain('func doorUploadViewJson(stateJson: String, recordJson: String, nowIso: String, cloudConnected: Bool, deviceId: String) throws -> String? {');
    expect(doors).toContain('static func readUploadViewJson(_ text: String) throws -> UploadView {\n        try JSONDecoder().decode(UploadView.self, from: Data(text.utf8))');
    const contract = engineContractSwift();
    const answers = engineOptionalAnswersSwift();
    // The optional door's types are in their own file; the contract's file names none of them.
    expect(contract).not.toContain('UploadView');
    expect(answers).toContain('struct UploadView: Codable, Equatable, Hashable, Sendable {');
    // Reached only through UploadView's sections, it is still read (Codable), and open.
    expect(answers).toContain('enum UploadViewSection: Codable, Equatable, Hashable, Sendable {');
    expect(answers).toContain('    case unknown(String)');
    expect(answers).toContain('        case let tag:\n            self = .unknown(tag)');
    expect(answers).toContain('        case .unknown(let tag):\n            try json.encode(tag, forKey: .kind)');
    // A closed union still refuses a case it does not list; one holding opaque JSON is not Hashable.
    expect(contract).toContain('debugDescription: "EngineFailure: no case \\(tag)")');
    expect(contract).toContain('enum EngineEdit: Encodable, Equatable, Sendable {');
    // Every field an older engine may leave out is optional, so its absence reads as nil.
    expect(answers).toContain('    let progress: UploadViewProgress?\n    let summary: String\n');
    expect(answers).toContain('    case undated(fileId: String, title: String, label: String, name: String, choose: String? = nil, chosen: String? = nil)');
  });
});
