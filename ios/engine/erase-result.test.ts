// US-11 AC13, US-25 AC16. The engine runs against an in-memory provider and phone.
import { describe, expect, it } from 'vitest';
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
      reason: 'unreachable', words: unreachable,
    });
  });

  // The same words can accompany a different reason. Only the typed result decides.
  // Phone steps: its erased chat file written; written and refused; no chat text, so keepChat never asked.
  for (const cloudChat of ['erased', 'unread', 'unreached'] as const) {
    it.each(['erased', 'write-failed', 'none'] as const)(`failed, website ${cloudChat}, phone %s`, (step) => {
      const failure = { success: false, reason: 'failed', error: unreachable, chatErased: step !== 'write-failed' } as const;
      const result = JSON.parse(eraseResult(failure, cloudChat, step === 'none' ? null : chat, null, step === 'erased'));
      expect(result).toMatchObject({ ...failure, erased: false, view: null, chatHistory: step === 'none' ? null : chat });
      expect(result).not.toHaveProperty('outcome');
      // US-11 AC19 (lead S58a): the shared sentence names the phone's chat only when its file was written.
      expect(result.words).toBe(step === 'erased' ? `${unreachable} Your chat history was deleted.` : unreachable);
    });
  }

  for (const record of ['erased', 'not-saved', 'pending'] as const) {
    for (const [cloudChat, problem] of [['erased', null], ['unread', 'unreadable'], ['unreached', 'unreachable']] as const) {
      it.each(['erased', 'unopened', 'write-failed', 'none', 'unasked'] as const)(`${record}, website ${cloudChat}, phone %s`, async (step) => {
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
        const history = { erased: chat, unopened: '{', 'write-failed': chat, none: null, unasked: chat }[step];
        // 'unasked': no keepChat, so the phone never wrote its chat file, though the chat step finished.
        const keepChat = step === 'unasked' ? undefined : () => step === 'write-failed' ? 'full' : '';
        const result = JSON.parse(await engine.cloudErase(history, NOW, keepChat));
        const { reason, words, ...legacy } = result;
        expect(legacy).toMatchObject({
          success: record === 'erased', erased: record !== 'not-saved', chatErased: step === 'erased' || step === 'none' || step === 'unasked',
          cloudChatErased: cloudChat === 'erased', cloudChatProblem: problem,
        });
        expect(legacy).not.toHaveProperty('outcome');
        // The phone writes an erased chat file only from chat text the engine could read.
        expect(legacy.chatHistory === null).toBe(step === 'unopened' || step === 'none');
        expect(legacy.error).toBe(record === 'pending' ? 'Cloud sync failed — your latest changes are still on this device.' : undefined);
        expect(legacy.view === null).toBe(record === 'not-saved');
        expect(reason).toBe(record === 'not-saved' ? 'not-saved' : record === 'pending' ? 'failed' : undefined);
        // US-11 AC19 (lead S58a): only an erase that did not land carries words, and they name the phone's
        // chat only when its erased file was written; a landed one keeps the phone's own words.
        expect(words).toBe(record !== 'not-saved' ? undefined : step === 'erased'
          ? 'Your health record was not deleted: the erase could not be saved. Your chat history was deleted. Try again.'
          : 'Your health record was not deleted: the erase could not be saved. Try again.');
      });
    }
  }
});
