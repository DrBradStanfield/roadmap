// @vitest-environment jsdom
/**
 * US-15 AC46: each thread's Delete control in the chat History list can be
 * found and used from the keyboard. It is named after its thread, a key press
 * on it is not taken over by the row (which opens the thread), and it shows
 * when it or its row has focus, and always on a screen with no hover.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
const surface = vi.hoisted(() => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
vi.mock('../lib/build-flags', () => surface);
import { ChatThreadList, COPY_KEPT } from './ChatThreadList';
import { cascaded, focusOn, nest } from '../testing/css-cascade';

const conversations = [
  { id: 'c1', title: 'Old thread', updatedAt: 'x', createdAt: 'x' },
  { id: 'c2', title: '', updatedAt: 'x', createdAt: 'x' },
];

function list() {
  const onSelect = vi.fn();
  const onDelete = vi.fn();
  const view = render(
    <ChatThreadList conversations={conversations} list="read" activeConversationId={null} className="t" onSelect={onSelect} onNew={() => {}} onDelete={onDelete} />,
  );
  return { view, onSelect, onDelete };
}

afterEach(cleanup);

describe('US-15 AC46 — the Delete control in the chat History list', () => {
  it('US-15 AC46c: a list with chats to delete says what may be kept, and an empty one does not', () => {
    const { view } = list();
    expect(view.getByText('We may keep a copy of a health question, with personal details removed.')).toBeTruthy();
    view.rerender(<ChatThreadList conversations={[]} list="read" activeConversationId={null} className="t" onSelect={vi.fn()} onNew={vi.fn()} onDelete={vi.fn()} />);
    expect(view.queryByText(COPY_KEPT)).toBeNull();
  });

  it('US-15 AC46c: the self-hosted page, whose questions never reach the server, has no such line', () => {
    surface.SHOPIFY_SURFACE = false;
    const { view } = list();
    expect(view.queryByText(COPY_KEPT)).toBeNull();
    surface.SHOPIFY_SURFACE = true;
  });

  it('US-15 AC46: each Delete control is named after its thread', () => {
    const { view } = list();
    expect(view.getByRole('button', { name: 'Delete conversation Old thread' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Delete conversation Untitled' })).toBeTruthy();
  });

  it.each(['Enter', ' '])('US-15 AC46: %j on the Delete control is left to the button, and does not open the thread', (key) => {
    const { view, onSelect } = list();
    const del = view.container.querySelector<HTMLButtonElement>('.chat-thread-delete')!;
    del.focus();
    // fireEvent returns false when a handler called preventDefault, which would
    // cancel the browser's click on the focused button.
    expect(fireEvent.keyDown(del, { key })).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])('US-15 AC46 control: %j on the row itself still opens the thread', (key) => {
    const { view, onSelect } = list();
    const row = view.getByRole('button', { name: /^Old thread/ });
    expect(fireEvent.keyDown(row, { key })).toBe(false);
    expect(onSelect).toHaveBeenCalledWith('c1');
  });

  it('US-15 AC46: styles.css shows the Delete control on focus, and always where there is no hover', () => {
    // jsdom applies no :focus-within or media queries, so this resolves the cascade from styles.css.
    const { view } = list();
    const del = view.getByRole('button', { name: 'Delete conversation Old thread' });
    expect(del.closest('.chat-thread-item')).not.toBeNull();
    const mouse = { width: 1280, hover: true };
    const row = del.closest('.chat-thread-item')!;
    expect(cascaded(del, 'opacity', mouse)).toBe('0'); // hidden until the row is hovered or focused
    expect(cascaded(del, 'opacity', { ...mouse, states: focusOn(row) })).toBe('1'); // the row has focus
    expect(cascaded(del, 'opacity', { ...mouse, states: focusOn(del) })).toBe('1'); // the control itself has focus
    expect(cascaded(del, 'opacity', { width: 1280, hover: false })).toBe('1'); // no hover: always shown
  });
});

describe('US-15 AC46e: Delete asks once, as a document\'s does', () => {
  function asked() {
    const all = list();
    const del = all.view.getByRole('button', { name: 'Delete conversation Old thread' });
    const said = all.view.container.querySelector('[aria-live="polite"]')!;
    fireEvent.click(del);
    return { ...all, del, said };
  }

  it('the first press turns the same button into "Confirm Delete", says so, and keeps the focus on it', () => {
    const { view, del, said, onDelete, onSelect } = asked();
    expect(view.getByRole('button', { name: 'Confirm Delete Old thread' })).toBe(del);
    expect([del.textContent, said.textContent]).toEqual(['Confirm Delete', 'Confirm Delete']);
    expect(document.activeElement).toBe(del);
    expect([onDelete.mock.calls, onSelect.mock.calls]).toEqual([[], []]);
  });

  it('the second press deletes that chat once and the question is gone', () => {
    const { del, said, onDelete } = asked();
    fireEvent.click(del);
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('c1', expect.anything());
    expect([del.textContent, said.textContent]).toEqual(['✕', '']);
  });

  it.each<[string, (del: HTMLElement) => void]>([
    ['Escape', (del) => { fireEvent.keyDown(del, { key: 'Escape' }); }],
    ['moving the focus away', (del) => { fireEvent.blur(del); }],
  ])('%s takes the question back, and the next press asks again', (_name, leave) => {
    const { del, said, onDelete } = asked();
    leave(del);
    expect([del.textContent, said.textContent]).toEqual(['✕', '']);
    fireEvent.click(del);
    expect(del.textContent).toBe('Confirm Delete');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Parameters<typeof ChatThreadList>[0]>]>([
    ['another tab deletes the chat', { conversations: conversations.slice(1) }],
    ['the list cannot be read', { list: 'failed' }],
  ])('%s: the question goes with the row, and the row that returns asks again', (_name, gone) => {
    const { view, onDelete } = asked();
    const draw = (props: Partial<Parameters<typeof ChatThreadList>[0]>) => view.rerender(
      <ChatThreadList conversations={conversations} list="read" activeConversationId={null} className="t" onSelect={vi.fn()} onNew={vi.fn()} onDelete={onDelete} {...props} />);
    const said = () => [...view.container.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent).join('');
    draw(gone);
    expect([view.queryByText('Old thread'), said()]).toEqual([null, '']);
    draw({});
    expect([view.queryByText('Confirm Delete'), said()]).toEqual([null, '']);
    fireEvent.click(view.getByRole('button', { name: 'Delete conversation Old thread' }));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('a finger on empty ground takes the question back where no blur follows, and one on the button does not', () => {
    const { view, del } = asked();
    fireEvent.pointerDown(del);
    expect(del.textContent).toBe('Confirm Delete');
    fireEvent.pointerDown(view.container);
    expect([del.textContent, document.activeElement]).toEqual(['✕', del]);
  });

  it('a double-click only asks, and a click of its own then deletes', () => {
    const { view, onDelete } = list();
    const del = view.getByRole('button', { name: 'Delete conversation Old thread' });
    for (const detail of [1, 2, 3]) fireEvent.click(del, { detail }); // a browser counts quick clicks in one place
    expect(del.textContent).toBe('Confirm Delete');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(del, { detail: 1 });
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('Enter held down only asks; a new Enter, and a held Tab, are left to the browser', () => {
    const { del } = asked();
    expect(fireEvent.keyDown(del, { key: 'Enter', repeat: true })).toBe(false); // no click follows
    expect(fireEvent.keyDown(del, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(del, { key: 'Tab', repeat: true })).toBe(true);
  });

  it('a mouse press on "Confirm Delete" does not move the focus, so Safari keeps the question', () => {
    const { del } = asked();
    expect(fireEvent.mouseDown(del)).toBe(false);
  });

  it('styles.css: the closed drawer beside the plan is hidden, so the browser takes the focus, and the question, away', () => {
    expect(cascaded(nest('chat-embed-drawer'), 'visibility', 390)).toBe('hidden');
    expect(cascaded(nest('chat-embed-drawer chat-embed-drawer--open'), 'visibility', 390)).toBe('visible');
  });

  it('styles.css: the question is shown without hover, and its row keeps its height', () => {
    const { del } = asked();
    const mouse = { width: 1280, hover: true };
    expect(cascaded(del, 'opacity', mouse)).toBe('1');
    expect([cascaded(del, 'height', mouse), cascaded(del, 'width', mouse)]).toEqual(['20px', 'auto']);
  });
});
