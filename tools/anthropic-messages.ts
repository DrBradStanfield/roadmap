// The one Anthropic Messages call the local paid tools share (T-4): the router harness
// (test-chatbot-matching-calls.ts), the YouTube dry run, the knowledge lint, the classifier test
// (test-classifier.ts) and the edit-tool test (test-tool-edits.ts). Each tool keeps its own
// handling of what comes back; only the request lives here.
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** POST one Messages body. A timeout or network failure throws, as fetch does; the caller decides what it means. */
export function postMessages(apiKey: string, body: object, o: { timeoutMs?: number; fetchImpl?: Fetch } = {}): Promise<Response> {
  return (o.fetchImpl ?? fetch)('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    ...(o.timeoutMs ? { signal: AbortSignal.timeout(o.timeoutMs) } : {}),
  });
}
