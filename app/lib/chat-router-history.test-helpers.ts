import type { AnthropicResult } from './anthropic.server';

/**
 * The model-call fake the router-history pins share (US-15 AC84). It stands in
 * for the Anthropic transport only, so the real classifier, router and answer
 * code build every request. Each call is recorded with what kind of call it
 * was, read from the request it builds: the classifier's message ends in
 * "Classification:", the router's carries "Current query:" and two system
 * blocks, anything else is the answer.
 */
export type CallKind = 'classifier' | 'router' | 'answer';
export interface ModelCall { kind: CallKind; purpose: string; streamed: boolean; body: Record<string, unknown> }

export interface ModelFake {
  calls: ModelCall[];
  /** The classifier's reply text ('ROUTE' unless set). */
  classifierSays: string;
  /** The router's picks (none unless set). */
  routerPicks: string[];
  call: (body: Record<string, unknown>, purpose: string) => Promise<AnthropicResult>;
  stream: (body: Record<string, unknown>, onEvent: (e: { type: 'text'; text: string }) => void, purpose: string) => Promise<AnthropicResult>;
  /** The user text each kind of call was sent, in call order. */
  sent: (kind: CallKind) => string[];
  reset: () => void;
}

const usage = { inputTokens: 1, outputTokens: 1, cacheCreationTokens: 0, cacheReadTokens: 0 };

function kindOf(body: Record<string, unknown>): CallKind {
  const messages = body.messages as Array<{ content: unknown }> | undefined;
  const first = messages?.[0]?.content;
  if (messages?.length === 1 && typeof first === 'string' && first.endsWith('\n\nClassification:')) return 'classifier';
  if (messages?.length === 1 && typeof first === 'string' && first.includes('Current query: ')
    && Array.isArray(body.system) && body.system.length === 2) return 'router';
  return 'answer';
}

export function modelFake(): ModelFake {
  const fake: ModelFake = {
    calls: [],
    classifierSays: 'ROUTE',
    routerPicks: [],
    async call(body, purpose) {
      const kind = kindOf(body);
      fake.calls.push({ kind, purpose, streamed: false, body: structuredClone(body) });
      const content = kind === 'classifier' ? fake.classifierSays
        : kind === 'router' ? JSON.stringify({ handles: fake.routerPicks }) : 'Synthetic answer';
      return { content, usage, contentBlocks: [{ type: 'text', text: content }] as AnthropicResult['contentBlocks'], stopReason: 'end_turn' };
    },
    async stream(body, onEvent, purpose) {
      fake.calls.push({ kind: kindOf(body), purpose, streamed: true, body: structuredClone(body) });
      onEvent({ type: 'text', text: 'Synthetic answer' });
      return { content: 'Synthetic answer', usage, contentBlocks: [{ type: 'text', text: 'Synthetic answer' }] as AnthropicResult['contentBlocks'], stopReason: 'end_turn' };
    },
    sent: (kind) => fake.calls.filter(c => c.kind === kind)
      .map(c => (c.body.messages as Array<{ content: string }>)[0].content),
    reset() { fake.calls.length = 0; fake.classifierSays = 'ROUTE'; fake.routerPicks = []; },
  };
  return fake;
}

/** The router's user text for a turn, as routeQuery writes it. */
export function routerText(current: string, first?: string, recent: string[] = []): string {
  const lines: string[] = [];
  if (first) lines.push(`First: ${first}`);
  if (recent.length) lines.push(`Recent:\n${recent.map(m => `    - ${m}`).join('\n')}`);
  return `${lines.length ? `Conversation context:\n${lines.map(l => `  ${l}`).join('\n')}\n\n` : ''}Current query: ${current}`;
}

/** The classifier's user text for a turn, as classifyMessage writes it (it reads the last two recent turns). */
export function classifierText(current: string, first?: string, recent: string[] = []): string {
  const lines: string[] = [];
  if (first) lines.push(`First user message in this conversation: ${first}`);
  if (recent.length) lines.push(`Recent user turns:\n${recent.slice(-2).map(m => `  - ${m}`).join('\n')}`);
  if (!lines.length) lines.push('(new conversation, no prior turns)');
  return `${lines.join('\n\n')}\n\nCurrent message: ${current}\n\nClassification:`;
}

/** Alternating user and assistant turns, oldest first: "u0", "a1", "u2", … */
export function alternating(count: number, prefix = 'Turn'): Array<{ role: 'user' | 'assistant'; content: string }> {
  return Array.from({ length: count }, (_, i) => ({ role: i % 2 === 0 ? 'user' as const : 'assistant' as const, content: `${prefix} ${i}` }));
}
