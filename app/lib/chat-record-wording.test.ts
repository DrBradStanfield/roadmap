import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildSystemBlocks } from './chat.server';
import { requireChatDocs } from './chat-system-prompt.server';
import { savedChatBlock, SAVED_CHAT_BY_RETENTION } from './chat-save-answers';
import { LIMIT_CHAT_RULE, MINOR_CHAT_RULE, NO_PLAN_CHAT_RULE, NO_SEX_CHAT_RULE } from '../../packages/health-core/src/chat-context';
import { RECORD_PROMPT_SWAPS, recordWording } from '../../packages/health-core/src/chat-record-wording';
import { chatToolsFor } from '../../packages/health-core/src/chat-tools';
import { roadmapResultText } from '../../packages/health-core/src/run-roadmap';
import { APP_RUN_ROADMAP_TOOL, RUN_ROADMAP_TOOL } from '../../packages/health-core/src/run-roadmap-tool';

// US-77 AC16 (Brad 2026-12-10): the iPhone app's turn reads the record composition's words in place of the
// sentences that say "plan"; every other turn reads the prompt and run_roadmap exactly as before.

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const savedChat = savedChatBlock(SAVED_CHAT_BY_RETENTION.none);
const count = (text: string, part: string) => text.split(part).length - 1;

/** The ten sentences as Brad approved them, whole, as the app's turn reads them. */
const APPROVED = [
  // 1 and 6: the limit rule.
  'A value written with a symbol ("> 60", "< 5": in `latestValues` or a `measurementHistory` point with a `comparator`) is a lab limit, not the number: say it as printed, never as an exact value, and never grade it yourself. The record does not grade values: say it as printed, and leave its meaning to their doctor.',
  // 2: the no-sex rule.
  "When the user's health data has `missingInputs` naming `sex`, the record has no ideal body weight or protein target, and its screening rows that depend on sex are left out: never work them out yourself or assume a sex; say they need sex, and ask for it, unless a tool result this turn gives the sex; then use that plan. Once they state it, propose saving it with `propose_profile_edit` when you have that tool; they can also enter it in the roadmap tool.",
  // 3: explain the cards.
  '- **Explain the cards in their record**: the guidelines behind each, citing tags and DOIs. Cite guideline tags (e.g., "AHA 2018") and DOI references from the evidence section. Use the user\'s actual numbers in their preferred unit system.',
  // 4: analyse my data.
  "report what their record holds: their values as recorded, and the record's cards (attention cards first) and the info cards in one sentence; for a value with no card or verdict in the data, say the roadmap raises no card for it rather than calling it on target. The record gives no verdicts, so grade nothing; never judge a value against a threshold yourself.",
  // 5: the no-plan rule.
  'say in one plain sentence why: the record needs height to work out its numbers (BMI and waist-to-height ratio), and with it it can run their plan.',
  // 7: under 18.
  "Say plainly that the record is built for adults, and point them to their doctor (when a parent is asking, the child's doctor).",
  // 8: medicines and supplements.
  '- When a reply mentions a medicine, a dose change or a supplement the record raises, word it as something to consider discussing with their doctor:',
];

describe('US-77 AC16: the record wording, for the app turn alone', () => {
  it('every sentence it replaces is in the prompt once, and only the record words remain after', () => {
    const docs = requireChatDocs();
    const record = recordWording(docs.systemPrompt);
    for (const [full, words] of RECORD_PROMPT_SWAPS) {
      expect(count(docs.systemPrompt, full), full).toBe(1);
      expect(record).not.toContain(full);
      expect(record).toContain(words);
    }
    for (const sentence of APPROVED) expect(record).toContain(sentence);
    // The health-core rules read the same words where the prompt holds them.
    for (const rule of [NO_PLAN_CHAT_RULE, NO_SEX_CHAT_RULE, LIMIT_CHAT_RULE, MINOR_CHAT_RULE]) {
      expect(docs.systemPrompt).toContain(rule);
      expect(record).toContain(recordWording(rule));
      expect(recordWording(rule)).not.toBe(rule);
    }
  });

  it("the web turn's prompt is the file, byte for byte (same hash); the app's differs only in the first block", () => {
    const web = buildSystemBlocks('{}', { surfaceContext: 'DOCTOR', savedChat });
    const app = buildSystemBlocks('{}', { surfaceContext: 'DOCTOR', savedChat, wording: recordWording });
    expect(sha(web[0].text)).toBe(sha(requireChatDocs().systemPrompt));
    // The file's own sentences, untouched on the web turn.
    for (const [full] of RECORD_PROMPT_SWAPS) expect(web[0].text).toContain(full);
    expect(app[0].text).toBe(recordWording(web[0].text));
    expect(app[0].cache_control).toEqual(web[0].cache_control);
    expect(app.slice(1)).toEqual(web.slice(1));
    // Discord and YouTube pass no `wording`: the file's words (platform-chat.server.ts, youtube-bot-pipeline.server.ts).
    expect(buildSystemBlocks('{}', { savedChat })[0].text).toBe(web[0].text);
  });

  it("run_roadmap: the web's tool is unchanged; the app's says record in the two approved places", () => {
    const said = [{ role: 'user' as const, content: 'LDL 4.1' }];
    const web = chatToolsFor(said, true, false).find((t) => t.name === 'run_roadmap')!;
    const app = chatToolsFor(said, true, true).find((t) => t.name === 'run_roadmap')!;
    expect(web).toBe(RUN_ROADMAP_TOOL);
    expect(app).toBe(APP_RUN_ROADMAP_TOOL);
    expect(app.input_schema).toBe(RUN_ROADMAP_TOOL.input_schema);
    expect(app.description).toContain('and get back the record it composes (the same JSON as the user data block). Use when they state values to add to the record view; it does not grade them. Use only the user\'s own values');
    expect(app.description).not.toContain('get back the plan it computes');
    expect(app.description).not.toContain('wants them assessed or analysed');
    // Only those two sentences differ.
    expect(app.description.replace('the record it composes', 'the plan it computes').replace('Use when they state values to add to the record view; it does not grade them.', ''))
      .toBe(RUN_ROADMAP_TOOL.description.replace(/Call it when [^.]*\(e\.g\. "analyse my data: LDL 4\.1 mmol\/L, BP 132\/84"\)\./, ''));
  });

  it("run_roadmap's no-plan note: the record's words on the app's turn, the old words elsewhere", () => {
    const run = { contextJson: null, applied: [], rejected: [] };
    expect(JSON.parse(roadmapResultText(run, true)).note).toBe("The stated values are used for this answer only; nothing was saved. No record view: the roadmap needs at least the user's height. Ask for it; do not assess the values yourself.");
    expect(roadmapResultText(run)).toBe(roadmapResultText(run, false));
    expect(JSON.parse(roadmapResultText(run)).note).toContain('No plan: the roadmap needs at least');
  });
});
