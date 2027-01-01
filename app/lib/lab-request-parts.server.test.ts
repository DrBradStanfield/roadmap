import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseLabRequest } from './lab-extract-one.server';

const body = (value: unknown) => Buffer.from(JSON.stringify(value));
const many = (unit: string) => Buffer.from(`{"pages":[${Array(3_000).fill(unit).join(',')}]}`);

afterEach(() => vi.restoreAllMocks());

describe('US-12 AC17e: a request with more parts than a report can have is refused unread', () => {
  it.each([
    ['empty pages', many('{}')],
    ['empty lists', many('[]')],
    ['numbers', many('1')],
    ['lists inside lists', Buffer.from(`{"pages":${'['.repeat(3_000)}${']'.repeat(3_000)}}`)],
    ['extra fields', Buffer.from(`{${Array.from({ length: 3_000 }, (_, i) => `"k${i}":0`).join(',')},"pages":[{"type":"text","content":"a"}]}`)],
    ['parts after a string that ends in a backslash', Buffer.from(`{"a":"\\\\","pages":[${Array(3_000).fill('{}').join(',')}]}`)],
  ])('%s', (_name, sent) => {
    const parse = vi.spyOn(JSON, 'parse');
    expect(parseLabRequest(sent)).toBeNull();
    expect(parse).not.toHaveBeenCalled();
  });

  it('reads the largest request: 100 pages with every field, whatever their text holds', () => {
    const content = '[{"a\\\\\\"b,c"},'.repeat(500);
    const pages = Array.from({ length: 100 }, () => ({ type: 'image', content, mimeType: 'image/jpeg' }));
    const sent = { inbox: true, pages, unitSystem: 'si', ownDates: true, undatedPrev: true, refusedRows: true };
    expect(parseLabRequest(body(sent))).toEqual(sent);
  });

  it('reads 2,000 parts and refuses 2,001', () => {
    const extra = (n: number) => Buffer.from(`{"pages":[{"type":"text","content":"a"}],"x":[${Array(n).fill(0).join(',')}]}`);
    expect(parseLabRequest(extra(1_995))).toEqual({ pages: [{ type: 'text', content: 'a' }] });
    expect(parseLabRequest(extra(1_996))).toBeNull();
  });

  it.each(['{"pages":["', '{"a":"\\"', '', '"'])('a body cut short (%j) is refused', (cut) => {
    expect(parseLabRequest(Buffer.from(cut))).toBeNull();
  });
});
