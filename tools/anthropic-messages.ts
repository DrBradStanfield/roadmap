export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function postMessages(apiKey: string, body: object, o: { timeoutMs?: number; fetchImpl?: Fetch } = {}): Promise<Response> {
  return (o.fetchImpl ?? fetch)('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    ...(o.timeoutMs ? { signal: AbortSignal.timeout(o.timeoutMs) } : {}),
  });
}
