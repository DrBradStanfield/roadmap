// @vitest-environment jsdom
/**
 * US-09 AC1b: each box of the GitHub and own-server connect forms has a name
 * of its own, the words its placeholder shows, so a filled box still says
 * what it holds. Issue #1893 (the boxes half). Real picker; only Sentry and
 * product events are fakes. Every value typed is synthetic.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, type RenderResult } from '@testing-library/react';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));

import { BackendPickerModal } from './backend-picker';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** Each form: the picker button that opens it, then each box's name, type and a synthetic value. */
const FORMS = [
  {
    open: /^GitHub/,
    boxes: [
      { name: 'Fine-grained token (one repo, Contents read+write)', type: 'password', typed: 'test-token-good' },
      { name: 'Owner (your GitHub user or org)', type: 'text', typed: 'someone' },
      { name: 'Repository name', type: 'text', typed: 'health' },
    ],
  },
  {
    open: /^Your own server/,
    boxes: [
      { name: 'WebDAV folder URL (https://…)', type: 'text', typed: 'https://dav.example.test/health/' },
      { name: 'Username', type: 'text', typed: 'someone' },
      { name: 'Password / app password', type: 'password', typed: 'test-password-good' },
    ],
  },
] as const;

function openForm(view: RenderResult, open: RegExp): void {
  fireEvent.click(view.getByRole('button', { name: open }));
}

/** The box a screen reader names `name`: one element, named by its label, showing the same words as its placeholder. */
function box(view: RenderResult, name: string): HTMLInputElement {
  const found = view.getAllByLabelText(name, { exact: true });
  expect(found).toHaveLength(1);
  const input = found[0] as HTMLInputElement;
  expect(input.tagName).toBe('INPUT');
  expect(input.getAttribute('placeholder')).toBe(name);
  return input;
}

describe.each(FORMS)('US-09 AC1b: the form behind $open names each box', ({ open, boxes }) => {
  it('names each empty box with its placeholder, and keeps its type', () => {
    const view = render(<BackendPickerModal current="local" onClose={() => undefined} />);
    openForm(view, open);
    for (const b of boxes) expect(box(view, b.name).type).toBe(b.type);
    expect(view.container.ownerDocument.querySelectorAll('.hr-sync-form input')).toHaveLength(boxes.length);
  });

  it('keeps each name once the box holds text, and the name never holds the text', () => {
    const view = render(<BackendPickerModal current="local" onClose={() => undefined} />);
    openForm(view, open);
    for (const b of boxes) fireEvent.change(box(view, b.name), { target: { value: b.typed } });
    for (const b of boxes) {
      const input = box(view, b.name);
      expect(input.value).toBe(b.typed);
      expect(input.getAttribute('aria-label')).not.toContain(b.typed);
    }
  });

  it('keeps each name after Back and coming back, and after the text is erased', () => {
    const view = render(<BackendPickerModal current="local" onClose={() => undefined} />);
    openForm(view, open);
    for (const b of boxes) fireEvent.change(box(view, b.name), { target: { value: b.typed } });
    fireEvent.click(view.getByRole('button', { name: '← Back' }));
    expect(view.queryAllByLabelText(boxes[0].name, { exact: true })).toHaveLength(0);
    openForm(view, open);
    for (const b of boxes) fireEvent.change(box(view, b.name), { target: { value: '' } });
    for (const b of boxes) expect(box(view, b.name).value).toBe('');
  });
});
