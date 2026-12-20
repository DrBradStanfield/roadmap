/**
 * US-32 AC9d: when the hosted server files the issue itself, its proposal and
 * answer name the title as it is filed, after the cap, so a person approves the
 * title that goes public. With no filer, the proposal and the link keep it whole.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FeedbackFiler, FeedbackIssue } from './mcp-feedback';
import { MAX_NAME_LENGTH } from './lab-extraction';

const NOW = '2026-09-01T09:00:00.000Z';
const PREFIX = '[connector] ';
const ROOM = MAX_NAME_LENGTH - PREFIX.length;
const DETAIL = 'Steps: call correct_value twice.';

/** The feedback module with the repository public or hidden. */
async function feedback(isPublic: boolean): Promise<typeof import('./mcp-feedback')> {
  vi.resetModules();
  vi.doMock('./plan', async (importOriginal) => ({ ...(await importOriginal<typeof import('./plan')>()), REPO_PUBLIC: isPublic }));
  try {
    return await import('./mcp-feedback');
  } finally {
    vi.doUnmock('./plan');
    vi.resetModules();
  }
}

/** What the proposal shows, what the filer is handed, and what the confirm answer says, for one title. */
async function roundTrip(title: string, isPublic = true) {
  const { reportFeedback, fileFeedback } = await feedback(isPublic);
  const request = { kind: 'bug' as const, title, detail: DETAIL };
  const proposal = reportFeedback(request, NOW, true, true);
  const seen: FeedbackIssue[] = [];
  const filer: FeedbackFiler = async (issue) => { seen.push(issue); return { ok: true, url: 'https://example.invalid/1', number: 1 }; };
  const filed = await fileFeedback(request, NOW, filer);
  if (proposal.status !== 'ok' || filed.status !== 'ok') throw new Error(`expected ok: ${proposal.text} / ${filed.text}`);
  expect(seen).toHaveLength(1);
  expect(seen[0].title.startsWith(PREFIX)).toBe(true);
  return {
    proposal: { text: proposal.text, title: (proposal.data as { title: string }).title },
    // The title as it lands on the issue, with the zero-width spaces that make it inert taken back out.
    issueTitle: seen[0].title.slice(PREFIX.length).replace(/\u200b/g, ''),
    answerTitle: (filed.data as { title: string }).title,
  };
}

const HALF_PAIR = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('US-32 AC9d: the title a person approves is the title that is filed', () => {
  const WITNESS = 'correct_value refused a row it should have accepted when the unit was omitted on the second call of the flow ab';
  const FULL = `${'the plan page drops a row on save '.repeat(4)}`.slice(0, MAX_NAME_LENGTH - 1) + 'z';
  const rows: Array<[string, string, string]> = [
    // [what the row is, title sent, title filed and shown]
    ['the reported title, longer than the room', WITNESS, WITNESS.slice(0, ROOM)],
    ['the longest title the schema takes', FULL, FULL.slice(0, ROOM)],
    ['a title one past the room', 'q'.repeat(ROOM + 1), 'q'.repeat(ROOM)],
    ['a title that just fits', 'q'.repeat(ROOM), 'q'.repeat(ROOM)],
    ['a short title', 'correct_value refused a row', 'correct_value refused a row'],
    ['an emoji astride the cut is dropped, not halved', `${'b'.repeat(ROOM - 1)}\u{1F600} more`, 'b'.repeat(ROOM - 1)],
    ['an emoji ending at the cut is kept whole', `${'b'.repeat(ROOM - 2)}\u{1F600} more`, `${'b'.repeat(ROOM - 2)}\u{1F600}`],
    ['a control character is taken out before the cut', `${'d'.repeat(10)}\u0007${'d'.repeat(ROOM)}`, 'd'.repeat(ROOM)],
    ['a mention before the cut is cut as raw text', `${'c'.repeat(ROOM - 3)} @ab more`, `${'c'.repeat(ROOM - 3)} @a`],
  ];

  for (const [name, title, expected] of rows) {
    it(`${name}: proposal, issue and answer agree`, async () => {
      expect(title.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
      const { proposal, issueTitle, answerTitle } = await roundTrip(title);
      expect(issueTitle).toBe(expected);
      expect(proposal.title).toBe(expected);
      expect(answerTitle).toBe(expected);
      expect(proposal.text.startsWith(`Would file a PUBLIC GitHub issue (bug): “${expected}”.\n\n${DETAIL}\n\n`)).toBe(true);
      expect(HALF_PAIR.test(issueTitle + proposal.text + answerTitle)).toBe(false);
    });
  }

  it('the hidden-repository proposal names the title as filed too', async () => {
    const { proposal, issueTitle } = await roundTrip(WITNESS, false);
    expect(issueTitle).toBe(WITNESS.slice(0, ROOM));
    expect(proposal.text.startsWith(`Would file “${WITNESS.slice(0, ROOM)}” (bug) as `)).toBe(true);
    expect(proposal.title).toBe(WITNESS.slice(0, ROOM));
  });

  it('the link a person submits themselves keeps the whole title, as GitHub takes it with no prefix', async () => {
    const { reportFeedback } = await feedback(true);
    const link = reportFeedback({ kind: 'bug', title: WITNESS, detail: DETAIL }, NOW);
    if (link.status !== 'ok') throw new Error(link.text);
    const data = link.data as { title: string; url: string };
    expect(data.title).toBe(WITNESS);
    expect(new URL(data.url).searchParams.get('title')).toBe(WITNESS);
    // Only a proposal from a server that files is cut: a link keeps the whole title even beside a filer.
    expect(reportFeedback({ kind: 'bug', title: WITNESS, detail: DETAIL }, NOW, false, true)).toMatchObject({ data: { title: WITNESS } });
  });

  it('a hosted server with no token proposes, then returns the link, both with the whole title', async () => {
    const { reportFeedback } = await feedback(true);
    const request = { kind: 'bug' as const, title: WITNESS, detail: DETAIL };
    const proposal = reportFeedback(request, NOW, true, false);
    const link = reportFeedback(request, NOW);
    if (proposal.status !== 'ok' || link.status !== 'ok') throw new Error(`${proposal.text} / ${link.text}`);
    expect(proposal.text.startsWith(`Would file a PUBLIC GitHub issue (bug): “${WITNESS}”.\n\n`)).toBe(true);
    expect((proposal.data as { title: string }).title).toBe(WITNESS);
    const data = link.data as { title: string; url: string };
    expect(data.title).toBe(WITNESS);
    expect(new URL(data.url).searchParams.get('title')).toBe(WITNESS);
  });

  it('a value the cut would make is still refused, with an emoji astride the cut', async () => {
    const { fileFeedback, reportFeedback } = await feedback(true);
    const lead = 'the plan page shows rows '.repeat(5);
    // The cut leaves "... 140 mg" then half an emoji; the whole title reads "140 mg" then a whole emoji.
    const title = `${lead}`.slice(0, ROOM - 8) + ' 140 mg\u{1F600}x';
    expect(title.slice(0, ROOM).endsWith('140 mg\uD83D')).toBe(true);
    const seen: FeedbackIssue[] = [];
    const filer: FeedbackFiler = async (issue) => { seen.push(issue); return { ok: true, url: 'https://example.invalid/1', number: 1 }; };
    expect(await fileFeedback({ kind: 'bug', title, detail: DETAIL }, NOW, filer)).toMatchObject({ status: 'rejected', reason: 'health-value' });
    expect(reportFeedback({ kind: 'bug', title, detail: DETAIL }, NOW, true, true)).toMatchObject({ status: 'rejected', reason: 'health-value' });
    expect(seen).toHaveLength(0);
  });
});

describe('US-32 AC9d: on a server that files, the receipt reads the title cut as the proposal shows it', () => {
  const LONG = `${'the plan page drops a row on save '.repeat(4)}`.slice(0, ROOM + 6);
  it('the whole, shown and changed-tail titles share one identity; a title changed within the shown one does not', async () => {
    const { canonicalFeedback } = await feedback(true);
    const id = (title: unknown, canFile = true) => canonicalFeedback({ kind: 'bug', title, detail: DETAIL }, canFile);
    for (const title of [LONG.slice(0, ROOM), `${LONG.slice(0, ROOM)}XXXXXX`, `  ${LONG}\n`, LONG.toUpperCase()]) expect(id(title)).toEqual(id(LONG));
    expect(id(LONG.slice(0, ROOM), false)).not.toEqual(id(LONG, false));
    expect(id(`Z${LONG.slice(1)}`)).not.toEqual(id(LONG));
    // "İ" folds to two code units: the cut comes before the fold, so the last shown letter still counts.
    const dotted = `${'\u0130'.repeat(60)}${'b'.repeat(55)}`;
    expect(id(`${dotted.slice(0, ROOM - 1)}c`)).not.toEqual(id(dotted));
    // An emoji astride the cut is dropped, and a title that is not text is folded as itself.
    expect(id(`${'b'.repeat(ROOM - 1)}\u{1F600} more`)).toEqual(id('b'.repeat(ROOM - 1)));
    for (const title of [42, undefined, null, ['a']]) expect(id(title).title).toEqual(title);
  });
});
