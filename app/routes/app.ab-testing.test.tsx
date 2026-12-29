// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useActionData, useLoaderData, useSubmit } from 'react-router';
import ABTesting, { action, loader } from './app.ab-testing';

const { list, update, single, graphql, counts } = vi.hoisted(() => ({
  list: vi.fn(), update: vi.fn(), single: vi.fn(), graphql: vi.fn(), counts: vi.fn(),
}));
vi.mock('../lib/admin-shop.server', () => ({
  authenticateOwnerAdmin: vi.fn(), authenticateAdmin: async () => ({ admin: { graphql } }),
}));
vi.mock('../lib/supabase.server', () => import('../lib/supabase-ab.server'));
vi.mock('../lib/supabase-client.server', () => ({
  supabaseAdmin: {
    rpc: counts,
    from: () => ({
      select() { return this; }, eq() { return this; }, insert() { return this; },
      order: list, single, maybeSingle: single, update: () => ({ eq: update }),
    }),
  },
}));
vi.mock('react-router', async importOriginal => ({
  ...await importOriginal<typeof import('react-router')>(),
  useLoaderData: vi.fn(), useActionData: vi.fn(), useSubmit: vi.fn(),
  useNavigation: () => ({ state: 'idle' }),
}));

const failed = { data: null, error: { message: 'Unavailable' } };
const test = { id: 'one', name: 'First', target: 'heading', status: 'active', variants: [] };
const request = new Request('https://example.invalid/app/ab-testing');
const post = async (intent: string) => {
  const body = new URLSearchParams({ intent, testId: test.id });
  return (await action({ request: new Request(request, { method: 'POST', body }) } as Parameters<typeof action>[0])).data;
};

describe('US-51 AC2 A/B admin', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    list.mockResolvedValue({ data: [] });
    update.mockResolvedValue({ count: 1 });
    single.mockResolvedValue({ data: test });
    graphql.mockResolvedValue({ json: async () => ({ data: {
      shop: { id: 'shop' }, metafieldsDelete: { userErrors: [] }, metafieldsSet: { userErrors: [] },
    } }) });
    vi.mocked(useLoaderData).mockReturnValue({ tests: [], resultsMap: {}, error: null });
  });
  afterEach(cleanup);

  it.each(['tests', 'counts'])('shows a load error for unavailable %s', async part => {
    list.mockResolvedValue(part === 'tests' ? failed : { data: [test] });
    counts.mockResolvedValue(failed);
    vi.mocked(useLoaderData).mockReturnValue((await loader({ request } as Parameters<typeof loader>[0])).data);
    render(<ABTesting />);
    expect(screen.queryByText(/No tests yet/)).toBeNull();
    expect(screen.getByText('Failed to load A/B tests.')).toBeTruthy();
  });

  it.each(['activate', 'pause', 'complete'])('stops on a failed %s', async intent => {
    update.mockResolvedValue(failed);
    expect(await post(intent)).toMatchObject({ success: false, error: expect.any(String) });
    expect(graphql).not.toHaveBeenCalled();
  });

  it('US-51 distinguishes unknown status and publication writes from refusals', async () => {
    update.mockResolvedValueOnce({ ...failed, status: 503 });
    expect((await post('pause')).error).toMatch(/may.*check the list/i);
    update.mockResolvedValueOnce({ ...failed, status: 403 });
    expect((await post('pause')).error).toBe('Failed to update test status.');
    graphql.mockResolvedValueOnce({ json: async () => ({ data: { shop: { id: 'shop' } } }) }).mockRejectedValueOnce(new TypeError());
    expect((await post('pause')).error).toMatch(/storefront.*may.*check the list/i);
  });

  it('US-51 keeps a refused Shopify publication definite', async () => {
    graphql.mockResolvedValueOnce({ json: async () => ({ data: { shop: { id: 'shop' } } }) })
      .mockRejectedValueOnce(Object.assign(new Error(), { response: { code: 403 } }));
    expect((await post('pause')).error).toBe('Status saved. Could not update the storefront.');
  });

  it('requires a matching test before publishing', async () => {
    update.mockResolvedValue({ count: 0 });
    expect(await post('pause')).toMatchObject({ success: false });
    expect(graphql).not.toHaveBeenCalled();
  });

  it('reports an unavailable activation lookup as a read error', async () => {
    single.mockResolvedValue(failed);
    expect(await post('activate')).toMatchObject({ success: false, error: 'Failed to load A/B tests.' });
    expect(update).not.toHaveBeenCalled();
  });

  it('checks active targets before activation', async () => {
    list.mockResolvedValue(failed);
    expect(await post('activate')).toMatchObject({ success: false });
    expect(update).not.toHaveBeenCalled();
  });

  it('shows a publication error when the active list cannot be read after a pause', async () => {
    list.mockResolvedValue(failed);
    vi.mocked(useActionData).mockReturnValue(await post('pause'));
    expect(update).toHaveBeenCalledOnce();
    expect(graphql).not.toHaveBeenCalled();
    render(<ABTesting />);
    expect(screen.getByText(/storefront/i)).toBeTruthy();
  });

  it.each([[[], 'metafieldsDelete'], [[test], 'metafieldsSet']] as const)(
    'publishes the confirmed list %j via %s', async (rows, mutation) => {
      list.mockResolvedValue({ data: rows });
      expect(await post('complete')).toMatchObject({ success: true });
      expect(graphql).toHaveBeenLastCalledWith(expect.stringContaining(mutation), expect.anything());
    });

  it.each([
    { data: { metafieldsDelete: { userErrors: [{ message: 'Unavailable' }] } } },
    { errors: [{ message: 'Unavailable' }] },
  ])('shows a Shopify publication error alongside the saved status for %j', async response => {
    graphql.mockResolvedValueOnce({ json: async () => ({ data: { shop: { id: 'shop' } } }) })
      .mockResolvedValueOnce({ json: async () => response });
    vi.mocked(useActionData).mockReturnValue(await post('pause'));
    render(<ABTesting />);
    expect(screen.getByText(/storefront/i)).toBeTruthy();
  });

  it('keeps a rejected draft through a failed refresh and clears it on creation only', async () => {
    const submit = vi.fn();
    vi.mocked(useSubmit).mockReturnValue(submit);
    const { rerender } = render(<ABTesting />);
    fireEvent.click(screen.getByText('New Test'));
    const field = (label: string) => document.querySelector<HTMLInputElement>(`[label="${label}"]`)!;
    function enter(label: string, value: string) {
      field(label).value = value;
      fireEvent.input(field(label));
    }
    enter('Test Name', 'Trial');
    enter('Variant A Heading', 'First');
    enter('Variant B Heading', '   ');
    const create = () => screen.getByText('Create Test', { selector: 's-button' });
    expect.soft(create().getAttribute('disabled')).toBe('true');
    enter('Variant B Heading', 'Second');
    expect.soft(create().getAttribute('disabled')).toBe('false');
    fireEvent.click(create());
    expect(submit).toHaveBeenCalledOnce();
    const save = async () => {
      const body = new URLSearchParams(Object.fromEntries(submit.mock.calls[0][0]));
      const result = await action({ request: new Request(request, { method: 'POST', body }) } as Parameters<typeof action>[0]);
      vi.mocked(useActionData).mockReturnValue(result.data);
      rerender(<ABTesting />);
    };
    single.mockResolvedValueOnce({ ...failed, status: 0 });
    const log = vi.spyOn(console, 'error');
    await save();
    expect(log).toHaveBeenCalledExactlyOnceWith('Failed to create AB test:', 'Write not confirmed');
    log.mockRestore();
    expect(screen.getByText(/may.*check the list/i)).toBeTruthy();
    single.mockResolvedValueOnce(failed);
    vi.mocked(useLoaderData).mockReturnValue({ tests: [], resultsMap: {}, error: 'Failed to load A/B tests.' });
    await save();
    expect(screen.getByText('Failed to create test')).toBeTruthy();
    expect(field('Test Name').getAttribute('value')).toBe('Trial');
    expect(field('Variant A Heading').getAttribute('value')).toBe('First');
    expect(field('Variant B Heading').getAttribute('value')).toBe('Second');
    vi.mocked(useLoaderData).mockReturnValue({ tests: [], resultsMap: {}, error: null });
    vi.mocked(useActionData).mockReturnValue(await post('pause'));
    rerender(<ABTesting />);
    expect(field('Test Name').getAttribute('value')).toBe('Trial');
    fireEvent.click(create());
    await save();
    fireEvent.click(screen.getByText('New Test'));
    expect(field('Test Name').getAttribute('value')).toBe('');
  });
});
