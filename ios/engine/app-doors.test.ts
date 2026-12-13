// US-52 AC5, AC6, AC20: the engine doors the app's chat uses, and the first lab import's
// doors gone, run in Node (AppChatLabTests.swift runs the chat's in JavaScriptCore).
import { readFileSync } from 'node:fs';
import { REPLY_NOT_SAVED } from '../../packages/health-core/src/chat-turn';
import { describe, expect, it } from 'vitest';
import {
  chatContextJson, chatDeleteJson, chatListJson, chatMessagesJson, chatRecordExchangeJson,
  settledJson,
} from './app-doors';
import { applyEdit, newRecord } from './my-data';
import { erasePhoneJson } from './erase';
import { answered } from './bundle.test-helpers';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { chatContextOf } from '../../packages/health-core/src/chat-context';
import { currentValueRows } from '../../packages/health-core/src/blood-tests';

const NOW = '2026-10-21T08:00:00.000Z';
const DEVICE = 'ios-test';

function record(...edits: Parameters<typeof applyEdit>[1][]): RoadmapFile {
  return edits.reduce((file, edit) => {
    const out = applyEdit(file, edit, NOW);
    if (!out.ok) throw new Error(out.message);
    return out.file;
  }, newRecord(NOW, DEVICE, 'en-NZ', 'Pacific/Auckland'));
}

/** An async door, then its settled answer, as Swift reads it. */
async function door(call: () => string) {
  expect(call()).toBe('');
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  return JSON.parse(settledJson());
}

describe('US-52 AC5: the chat context', () => {
  it('is the widget\'s payload (chatContextOf) over the plan\'s inputs and the dated rows', () => {
    const file = record(
      { kind: 'profile', sex: 'female', birthYear: 1970, birthMonth: 3, height: 165 },
      { kind: 'add', metric: 'ldl', value: 3.4, day: '2026-01-10' },
      { kind: 'add', metric: 'ldl', value: 2.9, day: '2026-09-10' },
    );
    const context = JSON.parse(chatContextJson(JSON.stringify(file), NOW, DEVICE));
    expect(context.unitSystem).toBe('si');
    expect(context.sex).toBe('female');
    expect(context.ldlC).toBe(2.9);
    expect(context.measurementHistory.ldl).toHaveLength(2);
    // Byte for byte what health-core builds for the same inputs.
    expect(context).toEqual(JSON.parse(JSON.stringify(chatContextOf(
      { ...context, unitSystem: undefined, medications: undefined, screenings: undefined, measurementHistory: undefined }, 'si', [], [],
      currentValueRows(file),
    ))));
  });
});

describe('US-52 AC6: chat history through ChatSession', () => {
  it('US-15 AC84, AC89: the phone uses the web history lines', () => {
    const swift = (file: string) => readFileSync(new URL(`../HealthRoadmap/Chat/${file}.swift`, import.meta.url), 'utf8');
    const web = readFileSync(new URL('../../widget-src/src/components/ChatThreadList.tsx', import.meta.url), 'utf8');
    const words = web.match(/HISTORY_UNAVAILABLE = '([^']+)'/)?.[1];
    expect(words).toBeTruthy();
    expect(swift('ChatHistoryStore')).toContain(JSON.stringify(words));
    expect(swift('ChatTranscript')).toContain(JSON.stringify(REPLY_NOT_SAVED));
  });

  it('US-15 AC86, AC108: the answer says beside its value whether the file holds the reply', async () => {
    const exchange = JSON.stringify({ conversationId: 'c1', isNew: true, userText: 'Question', assistantText: 'Answer' });
    const first = await door(() => chatRecordExchangeJson(null, exchange, NOW, DEVICE));
    expect(first.ok).toBe(true);
    expect(first.saved).toBe(true);
    const deleted = await door(() => chatDeleteJson(first.value, 'c1', NOW, DEVICE));
    const reply = await door(() => chatRecordExchangeJson(deleted.value, exchange, NOW, DEVICE));
    // ok with the unchanged file, as a released app reads it; saved false is the optional addition.
    expect(reply).toEqual({ ok: true, value: deleted.value, saved: false });
  });

  it('records, lists, reads and deletes conversations in the web\'s file', async () => {
    const first = await door(() => chatRecordExchangeJson(null, JSON.stringify({ conversationId: 'c1', isNew: true, userText: 'What is ApoB?', assistantText: 'A particle count.' }), NOW, DEVICE));
    expect(first.ok).toBe(true);
    const file = first.value as string;
    expect(JSON.parse(file).conversations[0]).toMatchObject({ id: 'c1', title: 'What is ApoB?' });

    const second = await door(() => chatRecordExchangeJson(file, JSON.stringify({ conversationId: 'c1', isNew: false, userText: 'And LDL?', assistantText: 'Related.', isFallback: true }), '2026-10-21T08:05:00.000Z', DEVICE));
    const list = await door(() => chatListJson(second.value, NOW, DEVICE));
    expect(list.value).toEqual([expect.objectContaining({ id: 'c1', title: 'What is ApoB?' })]);
    const messages = await door(() => chatMessagesJson(second.value, 'c1', NOW, DEVICE));
    expect(messages.value.map((m: { content: string }) => m.content)).toEqual(['What is ApoB?', 'A particle count.', 'And LDL?', 'Related.']);
    expect(messages.value[3].isFallback).toBe(true);

    const deleted = await door(() => chatDeleteJson(second.value, 'c1', NOW, DEVICE));
    expect((await door(() => chatListJson(deleted.value, NOW, DEVICE))).value).toEqual([]);
    expect(JSON.parse(deleted.value).conversations[0]).toMatchObject({ deleted: true, title: '', messages: [] });
  });
});


describe('US-52 AC13d: every stored file name is health-core\'s', () => {
  it('one call names a read: a ZIP member by zipMemberName, any other file on one line and capped', async () => {
    const entry = await import('./entry');
    const { zipMemberName } = await import('../../packages/health-core/src/lab-extraction');
    const long = `${'d'.repeat(260)}/letter.png`;
    const names = JSON.parse(entry.fileNamesJson(JSON.stringify([
      { zip: 'Records.zip', path: 'a/b.png' }, { zip: 'Records.zip', path: long },
      { name: 'Letter\u0007 one\n.pdf' }, { name: `Folder/${'e'.repeat(300)}.pdf` },
    ]))) as string[];
    expect(names[0]).toBe('Records.zip/a/b.png');
    expect(names[1]).toBe(zipMemberName('Records.zip', long));
    expect(names[1]).toBe(`~635451cb/${'d'.repeat(234)}/letter.png`);
    expect(names[2]).toBe('Letter one .pdf');
    expect(names[3]).toHaveLength(255);
  });
});

describe('US-25 AC6b: a settled door marks words meant for the person (review R8)', () => {
  // US-25 AC51: the settled answer is the envelope, a Refusal refused with its reason, any other failure failed.
  it('a Refusal settles as refused; any other failure does not', async () => {
    expect(await door(() => erasePhoneJson('[]', null, NOW, DEVICE)))
      .toEqual({ kind: 'refused', ok: false, reason: 'invalid-record', message: 'This file is not a health record.' });
    expect(await door(() => erasePhoneJson('{"hello":1}', null, NOW, DEVICE))).toMatchObject({ kind: 'failed', ok: false, reason: 'invalid-record' });
  });

  it('US-25 AC68: a newer phone record keeps its version refusal across row shapes', async () => {
    const text = JSON.stringify({ ...record(), schemaVersion: 999, measurements: {} });
    expect(await door(() => erasePhoneJson(text, null, NOW, DEVICE)))
      .toMatchObject({ ok: false, kind: 'refused', reason: 'record-too-new' });
  });

  // US-25 AC51 review: settledJson reads its answer once, as Swift does right after each settle call,
  // so a door that fails before it reaches settle never hands back the earlier door's answer.
  it('a door that throws before its work starts leaves no earlier door\'s answer in settledJson', async () => {
    const pending = { kind: 'failed', ok: false, reason: 'engine-error', message: 'pending' };
    const failsAtOnce: Array<() => unknown> = [
      () => chatRecordExchangeJson(null, 'not json', NOW, DEVICE),
      () => chatListJson('not json', NOW, DEVICE),
      () => (chatListJson as (...a: unknown[]) => string)(42, NOW, DEVICE),
      () => (erasePhoneJson as (...a: unknown[]) => string)(42, null, NOW, DEVICE),
    ];
    for (const fail of failsAtOnce) {
      expect(await door(() => chatListJson(null, NOW, DEVICE))).toEqual({ ok: true, value: [] });
      expect(fail).toThrow();
      expect(JSON.parse(settledJson())).toEqual(pending);
    }
  });
});

describe('US-52 AC20: the first lab import is gone from the engine', () => {
  it('no door of it is in the contract or the engine, and applyEditJson refuses its edit', async () => {
    const entry = await import('./entry');
    const { DOORS } = await import('./contract');
    const { OPTIONAL_DOORS } = await import('./contract-optional-doors');
    for (const name of ['labReviewJson', 'labSaveSummaryJson', 'cloudLabImport', 'labReviewGroupsJson']) {
      expect([name, name in entry, name in DOORS, name in OPTIONAL_DOORS]).toEqual([name, false, false, false]);
    }
    const edit = JSON.stringify({ kind: 'labImport', extractionJson: '{}', refs: ['v0'], reportDay: '2026-10-01' });
    expect(answered('applyEditJson', JSON.stringify(record()), edit, NOW, DEVICE))
      .toMatchObject({ kind: 'refused', ok: false, reason: 'invalid-edit', message: 'This change could not be read, so it was not saved.' });
  });
});
