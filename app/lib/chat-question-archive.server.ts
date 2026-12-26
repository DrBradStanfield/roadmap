import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { scrubQuestion, SCRUB_TIMEOUT_MS } from './chat-question-scrub.server';
import { withTimeout } from './cron-helpers.server';

const ARCHIVE_BUDGET_MS = 5 * 60_000;
// Reserve time for the conversation check and insert so scrubbing never uses the whole budget.
const ARCHIVE_WRITE_RESERVE_MS = 20_000;

// eligible = kept + skipped.
export interface ArchiveCounts {
  eligible: number;
  kept: number;
  skipped: number;
}

// Hold only questions whose rows have been blanked.
// The Shopify conversation id is for the deletion check only. Never store it.
interface PendingQuestion {
  platform: string;
  week: string;
  text: string;
  conversationId: string | null;
}

// eligible includes questions past the cap.
export interface Held {
  questions: PendingQuestion[];
  eligible: number;
  // Hold each row once. Never store or send row ids.
  // They could link a kept copy to its row.
  ids: Set<string>;
}

// Shuffle so the batch's order says nothing about the rows' order.
function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// The widget keeps no conversation here. Drop Shopify questions without a live conversation.
async function withLiveConversations(items: ScrubbedQuestion[]): Promise<ScrubbedQuestion[]> {
  const ids = [...new Set(items.flatMap((q) => (q.conversationId ? [q.conversationId] : [])))];
  let live = new Set<string>();
  if (ids.length) {
    const { data, error } = await supabaseAdmin!.from('chat_conversations').select('id').in('id', ids).limit(ids.length);
    if (error) throw new Error('conversation check failed');
    live = new Set((data ?? []).map((r: { id: string }) => r.id));
  }
  return items.filter((q) => q.platform !== 'shopify' || (q.conversationId !== null && live.has(q.conversationId)));
}

type ScrubbedQuestion = PendingQuestion & { question: string };

// Report counts only. Never include question text, database error details or hints.
export async function archiveQuestions({ questions, eligible }: Held): Promise<ArchiveCounts> {
  const counts = (kept: number) => ({ eligible, kept, skipped: eligible - kept });
  if (!questions.length) return counts(0);
  const until = Date.now() + ARCHIVE_BUDGET_MS;
  const left = () => until - Date.now();
  try {
    const scrubbed: ScrubbedQuestion[] = [];
    for (const q of questions) {
      const scrubTime = left() - ARCHIVE_WRITE_RESERVE_MS;
      if (scrubTime <= 0) break;
      const timeoutMs = Math.min(SCRUB_TIMEOUT_MS, scrubTime);
      // The outer limit holds even if the call never settles.
      const out = await withTimeout(scrubQuestion(q.text, { timeoutMs }), timeoutMs + 1_000, 'archive scrub').catch(() => null);
      if (out) scrubbed.push({ ...q, question: out });
    }
    // Immediately before the insert, so a DELETE during the scrub still counts.
    const live = await withTimeout(withLiveConversations(scrubbed), Math.max(left(), 1), 'archive conversation check');
    if (!live.length) return counts(0);
    const rows = shuffle(live.map(({ platform, week, question }) => ({ platform, week, question })));
    // Never time out the insert. A timed-out write can still commit,
    // and the counts must say what landed. Plain fetch replaces the client's 10 s limit.
    const { error } = await supabaseAdmin!.from('chat_question_archive', { fetch }).insert(rows);
    if (error) {
      reportArchiveFailure('insert');
      return counts(0);
    }
    return counts(rows.length);
  } catch {
    reportArchiveFailure('error');
    return counts(0);
  }
}

// The error itself may quote a question.
function reportArchiveFailure(stage: 'insert' | 'error'): void {
  console.error(`Chat question archive failed (${stage})`);
  Sentry.captureMessage('Chat question archive failed', {
    level: 'warning',
    tags: { feature: 'chat_question_archive', stage },
  });
}
