// US-11 AC13, US-25 AC16. The engine runs against an in-memory provider and phone.
import { describe, expect, it } from 'vitest';
import { eraseOutcomeWords } from '../../packages/health-core/src/erase-outcome';
import { eraseResult } from './erase-result';
import { FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';

const unreachable = 'Your cloud storage could not be reached, so nothing was deleted. Try again once it answers.';
const chat = JSON.stringify({
  schemaVersion: 1, conversations: [], meta: { updatedAt: NOW, lamport: 1, lastDeviceId: 'phone' },
});

describe('US-25 AC16, US-11 AC13: cloud erase answers', () => {
  it.each(['closed', 'offline'])('names an unreachable record before either chat step (%s)', async (mode) => {
    const cloud = new FakeDropbox();
    const { engine } = await phone(cloud);
    if (mode === 'offline') {
      await engine.cloudOpen('dropbox', 'phone', false, false);
      cloud.online = false;
    }
    expect(JSON.parse(await engine.cloudErase(chat, NOW))).toEqual({
      success: false, error: unreachable, erased: false, view: null,
      chatErased: false, cloudChatErased: false, cloudChatProblem: null, chatHistory: null,
      reason: 'unreachable', outcome: { record: 'failed', chat: null, cloudChat: null }, words: unreachable,
    });
  });

  // The same words can accompany a different reason. Only the typed result decides.
  for (const cloudChat of ['erased', 'unread', 'unreached'] as const) {
    it.each(['erased', 'unopened', 'write-failed'] as const)(`failed, website ${cloudChat}, phone %s`, (step) => {
      const failure = { success: false, reason: 'failed', error: unreachable, chatErased: step === 'erased' } as const;
      const result = JSON.parse(eraseResult(failure, cloudChat, step === 'unopened' ? null : chat, null));
      expect(result).toMatchObject({ ...failure, erased: false, view: null, outcome: { record: 'failed', chat: step, cloudChat } });
      // US-11 AC13 (lead S58a): the shared sentence for the phone's chat step; a file it could not write is not named.
      expect(result.words).toBe({
        erased: `${unreachable} Your chat history was deleted.`,
        unopened: `${unreachable} Your chat history could not be read, so it was not deleted.`,
        'write-failed': unreachable,
      }[step]);
      expect(result.words).toBe(eraseOutcomeWords({ record: 'failed', reason: unreachable, chat: step === 'write-failed' ? null : step }));
    });
  }

  for (const record of ['erased', 'not-saved', 'pending'] as const) {
    for (const [cloudChat, problem] of [['erased', null], ['unread', 'unreadable'], ['unreached', 'unreachable']] as const) {
      it.each(['erased', 'unopened', 'write-failed'])(`${record}, website ${cloudChat}, phone %s`, async (step) => {
        const cloud = new FakeDropbox();
        cloud.put(await recordWith([], 'web'));
        const { engine, state } = await phone(cloud);
        await engine.cloudOpen('dropbox', 'phone', false, false);
        if (problem === 'unreadable') cloud.chat = { text: '{', rev: 1 };
        cloud.chatAnswers = problem !== 'unreachable';
        // Refuse only the record upload. Website chat has its own outcome.
        const answer = cloud.answer.bind(cloud);
        cloud.answer = (url, headers, body) => {
          cloud.full = record !== 'erased' && headers['dropbox-api-arg'].includes('health-roadmap.json');
          return answer(url, headers, body);
        };
        if (record === 'not-saved') state.phoneWriteError = 'full';
        const result = JSON.parse(await engine.cloudErase(step === 'unopened' ? '{' : chat, NOW,
          () => step === 'write-failed' ? 'full' : ''));
        const { reason, outcome, ...legacy } = result;
        expect(legacy).toMatchObject({
          success: record === 'erased', erased: record !== 'not-saved', chatErased: step === 'erased',
          cloudChatErased: cloudChat === 'erased', cloudChatProblem: problem,
        });
        expect(legacy.error).toBe(record === 'pending' ? 'Cloud sync failed — your latest changes are still on this device.' : undefined);
        expect(legacy.view === null).toBe(record === 'not-saved');
        expect(reason).toBe(record === 'not-saved' ? 'not-saved' : record === 'pending' ? 'failed' : undefined);
        expect(outcome).toMatchObject({ record, chat: step, cloudChat });
        // US-11 AC13 (lead S58a): only an erase that did not land carries words; a landed one keeps the phone's own.
        expect(result.words).toBe(record !== 'not-saved' ? undefined : {
          erased: 'Your health record was not deleted: the erase could not be saved. Your chat history was deleted. Try again.',
          unopened: 'Your health record was not deleted: the erase could not be saved. Your chat history could not be read, so it was not deleted. Try again.',
          'write-failed': 'Your health record was not deleted: the erase could not be saved. Try again.',
        }[step]);
      });
    }
  }
});
