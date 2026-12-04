// @vitest-environment jsdom
/**
 * US-20 AC9: the upload window and the chat load beside the plan's bundle. Each boundary shows
 * "Loading…" in the box its part fills, then the part; a chunk that cannot load shows the tool's
 * own failure words there, and is reported. The pop-up chat keeps its "Open chat" button until
 * its panel is here. Synthetic: the parts are stand-ins whose import the test releases.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';

/** A dynamic import the test lets through. */
function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => { open = resolve; });
  return { passed, open };
}
const imports = vi.hoisted(() => ({ upload: null as null | { passed: Promise<void>; open: () => void }, section: null as null | { passed: Promise<void>; open: () => void } }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: sentry }));
vi.mock('./UploadModal', async () => {
  await imports.upload!.passed;
  return { UploadModal: ({ open }: { open: boolean }) => <p>Upload window {open ? 'open' : 'hidden'}</p> };
});
vi.mock('./ChatEmbed', async () => { throw new Error('Synthetic test: chunk failed'); });
vi.mock('./ChatSection', async () => {
  await imports.section!.passed;
  return { ChatSection: () => <p>Chat panel</p> };
});
imports.upload = gate();
imports.section = gate();
import { LazyChatEmbed, LazyChatSection, LazyUploadModal } from './lazy-parts';

afterEach(() => cleanup());

const uploadProps = { unitSystem: 'si' as const, onComplete: () => {}, onClose: vi.fn(), onOpen: () => {} };

describe('US-20 AC9: the plan\'s on-demand parts', () => {
  it('the upload window: nothing while hidden, "Loading…" in its frame once opened, then the window', async () => {
    const view = render(<LazyUploadModal {...uploadProps} open={false} />);
    expect(document.body.textContent).toBe('');
    view.rerender(<LazyUploadModal {...uploadProps} open />);
    const dialog = screen.getByRole('dialog', { name: 'Upload Health Records' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    act(() => { screen.getByRole('button', { name: 'Close' }).click(); });
    expect(uploadProps.onClose).toHaveBeenCalledTimes(1);
    await act(async () => { imports.upload!.open(); });
    expect(await screen.findByText('Upload window open')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Upload Health Records' })).toBeNull(); // the window draws its own
  });

  it('the inline chat: a chunk that cannot load says the tool\'s failure words in the chat\'s own card, and is reported', async () => {
    const cardRef = createRef<HTMLDivElement>();
    render(<LazyChatEmbed isLoggedIn={false} cardRef={cardRef} />);
    // The tab switch measures the card while it loads, so the frame holds the ref (hooks/useTabs).
    expect(cardRef.current?.classList.contains('chat-embed')).toBe(true);
    expect(screen.getByText('Ask about your plan')).toBeTruthy(); // the column's heading, as the chat draws it
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    expect(screen.getByText('The health tool encountered an error. Please refresh the page to try again.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Health by Dr Brad Chat' }).contains(screen.getByText('Something went wrong'))).toBe(true);
    expect(sentry.captureException).toHaveBeenCalledWith(expect.any(Error), { tags: { feature: 'chat_embed_load' } });
  });

  it('the pop-up chat: its button stays until the panel is here', async () => {
    render(<LazyChatSection loading={<button className="chat-fab">Open chat</button>} isLoggedIn={false} startExpanded />);
    expect(screen.getByRole('button', { name: 'Open chat' })).toBeTruthy();
    await act(async () => { imports.section!.open(); });
    expect(await screen.findByText('Chat panel')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull();
  });
});
