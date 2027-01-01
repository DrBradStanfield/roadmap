// @vitest-environment jsdom
/**
 * US-15 AC46d, US-06 AC36a: the chat's message box and the supplement search have a name of their own, in the words
 * their placeholder shows. A query by name here does not count a placeholder. Synthetic values.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChatComposer } from './ChatPanel';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

const noop = () => {};
type Chat = Parameters<typeof ChatComposer>[0]['chat'];
const composer = (messages: string[], inputText = '') => <ChatComposer className="" gate={null} onGateChange={noop} chat={{
  state: { messages, inputText, isOffline: false, isLoading: false }, actions: { handleInputChange: noop, handleSend: noop }, refs: { inputRef: { current: null } },
} as unknown as Chat} />;

it('US-15 AC46d: the message box keeps one name when the chat fills and the placeholder changes', () => {
  const view = render(composer([]));
  const box = screen.getByRole('textbox', { name: 'Ask a question' });
  expect(box.getAttribute('placeholder')).toBe('Ask a question');
  view.rerender(composer(['a synthetic turn'], 'a synthetic question'));
  expect(screen.getByRole('textbox', { name: 'Ask a question' })).toBe(box);
  expect(box.getAttribute('placeholder')).toBe('Ask a follow-up…');
});

const zinc: ApiSupplement = { id: 's-zinc', supplementKey: 'zinc', supplementName: 'Zinc', doseValue: null, doseUnit: null, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' };
it.each([['Add a supplement', []], ['Add another supplement', [zinc]]])('US-06 AC36a: the supplement search is named "%s", also once it holds text', (name, supplements) => {
  render(<SupplementsSection supplements={supplements} onSupplementChange={vi.fn()} onSupplementDelete={noop} />);
  fireEvent.click(screen.getByRole('button', { name: `+ ${name}` }));
  const box = screen.getByRole('textbox', { name });
  expect(box.getAttribute('placeholder')).toBe(`${name}...`);
  fireEvent.change(box, { target: { value: 'synthetic' } });
  expect(screen.getByRole('textbox', { name })).toBe(box);
});
