// @vitest-environment jsdom
/**
 * US-15 AC2: each opening of the pop-up chat emits the `chat_opened` product
 * event once. Both live bubbles (the tool's FloatingChat and the store-wide
 * site chat) mount ChatSection on open and unmount it on close, so the event
 * fires on mount. US-15 AC46a: the panel shows a conversation or History,
 * one mode changed through `transition`.
 *
 * Mocks the data and hook seams so only ChatSection's own behaviour is under test.
 */
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';

const trackProductEvent = vi.fn();
const loadConversationsIfNeeded = vi.fn();
const shownMessages: unknown[] = [];

vi.mock('../lib/server-api', () => ({ trackProductEvent: (...a: unknown[]) => trackProductEvent(...a) }));
vi.mock('../lib/chat-api', () => ({ getChatGate: () => null }));
vi.mock('./ChatKeyGate', () => ({ ChatKeyGate: () => null }));
vi.mock('./ChatMessageBubble', () => ({ ChatMessageBubble: () => null }));
vi.mock('../hooks/useChatState', () => ({
  MAX_CHARS: 2000,
  useChatState: () => ({
    state: {
      conversations: [],
      activeConversationId: null,
      messages: shownMessages,
      inputText: '',
      isLoading: false,
      isLocalSender: false,
      replying: false,
      load: 'none',
      error: null,
      pending: { thinking: '', text: '', status: '', sources: [] },
      approachById: {},
      isOffline: false,
    },
    actions: {
      handleInputChange: vi.fn(),
      selectConversation: vi.fn(),
      startNewChat: vi.fn(),
      handleSend: vi.fn(),
      handleDelete: vi.fn(),
      loadConversationsIfNeeded,
    },
    refs: { inputRef: { current: null }, messagesContainerRef: { current: null } },
  }),
}));

import { FloatingChat } from './FloatingChat';
import { ChatSection, transition } from './ChatSection';
import { setAssistantName } from '../lib/assistant-config';
import { DEFAULT_ASSISTANT_NAME } from '../lib/host-page';

afterEach(cleanup);

beforeEach(() => {
  setAssistantName(DEFAULT_ASSISTANT_NAME);
  trackProductEvent.mockClear();
  loadConversationsIfNeeded.mockClear();
});

describe('US-15 AC46a chat panel transitions', () => {
  it.each([
    ['conversation', 'history', 'history'],
    ['conversation', 'back', 'conversation'],
    ['conversation', 'select', 'conversation'],
    ['conversation', 'new', 'conversation'],
    ['history', 'history', 'history'],
    ['history', 'back', 'conversation'],
    ['history', 'select', 'conversation'],
    ['history', 'new', 'conversation'],
  ] as const)('%s + %s shows %s', (kind, event, next) => {
    expect(transition({ kind }, event)).toEqual({ kind: next });
  });
});

function ToolChat() {
  const [open, setOpen] = useState(false);
  return <FloatingChat floatingChat floatingChatOpen={open} setFloatingChatOpen={setOpen} formStage={4}
    chatSectionProps={{ isLoggedIn: true, guestInputs: () => null, prefetchedData: null,
      onProposeEdit: { ask: () => '', take: vi.fn(), leave: vi.fn() } }} />;
}

describe('US-15 AC2 chat_opened counts each opening', () => {
  it('mounts directly into the conversation and loads the list once', () => {
    const { container } = render(<ChatSection isLoggedIn />);
    expect(container.querySelector('textarea')).not.toBeNull();
    expect(trackProductEvent).toHaveBeenCalledWith('chat_opened');
    expect(loadConversationsIfNeeded).toHaveBeenCalledTimes(1);
  });

  it('the tool button opens a fresh conversation view after closing History', () => {
    const { getByRole } = render(<ToolChat />);
    const press = (name: string) => fireEvent.click(getByRole('button', { name }));
    expect(trackProductEvent).not.toHaveBeenCalled();
    press('Open chat');
    press('History');
    expect(getByRole('button', { name: '+ New Chat' })).toBeTruthy();
    expect(getByRole('dialog').querySelector('textarea')).toBeNull();
    press('Close chat');
    press('Open chat');
    expect(getByRole('dialog').querySelector('textarea')).not.toBeNull();
    expect(trackProductEvent.mock.calls).toEqual([['chat_opened'], ['chat_opened']]);
    expect(loadConversationsIfNeeded).toHaveBeenCalledTimes(2);
  });
});

// US-15 AC12: the brand store (microvitamin.com) has no plan and no roadmap
// page, so its chat names products; the doctor store keeps the plan wording.
describe('US-15 AC12 — chat copy follows the store surface', () => {
  it('doctor surface (default) keeps the plan wording', () => {
    const { container } = render(<ChatSection isLoggedIn />);
    const expanded = container.textContent;
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Health by Dr Brad Chat');
    expect(expanded).toContain('Discuss your health');
    expect(expanded).toContain('Answers use your record & the guidelines above');
    expect(expanded).toContain('Ask about your saved record, what a test measures, or what the guidelines and the research say. For your own results, talk to your doctor.');
  });

  it('brand surface names products, not a plan', () => {
    setAssistantName('MicroVitamin');
    const { container } = render(<ChatSection isLoggedIn surface="brand" />);
    const expanded = container.textContent;
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('MicroVitamin chat');
    expect(expanded).toContain('Ask MicroVitamin');
    expect(expanded).toContain('Products, ingredients, and the research behind them');
    expect(expanded).toContain("Ask what's in a product, how to take it, or what the evidence says about an ingredient. For orders and subscriptions, sign in to your account.");
    expect(expanded).not.toMatch(/\bplan\b|Discuss your health/);
    // Design review 2026-11-06: nothing to follow up yet.
    expect(container.querySelector('textarea')?.getAttribute('placeholder')).toBe('Ask a question');
  });

  it('the composer asks a question first, a follow-up once there is a reply', () => {
    shownMessages.push({ id: 'm1', role: 'assistant', content: 'Synthetic reply' });
    try {
      const { container } = render(<ChatSection isLoggedIn />);
      expect(container.querySelector('textarea')?.getAttribute('placeholder')).toBe('Ask a follow-up…');
    } finally { shownMessages.length = 0; }
  });
});
