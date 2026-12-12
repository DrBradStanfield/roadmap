// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { assertChatInput, collectChatPlace } from './webkit-phone-probes.mjs';

it('US-20 AC6 reports the page position and scroll limit for each chat placement assertion', () => {
  const bar = document.createElement('div');
  bar.className = 'hr-tabbar';
  document.body.append(bar);
  vi.stubGlobal('innerHeight', 664);
  vi.stubGlobal('scrollY', 999);
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 1663 });
  try {
    const place = collectChatPlace();
    for (const edges of [{ barTop: -10 }, { inputTop: -1 }, { inputTop: 0, inputBottom: 10 }]) {
      expect(() => assertChatInput({ open: { ...place, ...edges } })).toThrow(/scrollY=999, scrollHeight=1663, maxScrollY=999/);
    }
  } finally {
    Reflect.deleteProperty(document.documentElement, 'scrollHeight');
    vi.unstubAllGlobals();
    bar.remove();
  }
});
