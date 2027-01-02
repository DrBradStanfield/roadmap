export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function postMessages(apiKey: string, body: object, o: { timeoutMs?: number; fetchImpl?: Fetch } = {}): Promise<Response> {
  return (o.fetchImpl ?? fetch)('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    ...(o.timeoutMs ? { signal: AbortSignal.timeout(o.timeoutMs) } : {}),
  });
}

/** Prints the last text before a paid call. If nobody reads stdout any more, it ends the tool with 1 instead. */
export async function printBeforePaying(text: string): Promise<void> {
  const reported = () => {}; // the write below reports it
  process.stdout.on('error', reported);
  // Only a write shows that the reader has closed. `head -n 1` needs a moment to do so after its line.
  await new Promise(done => setTimeout(done, 500));
  if (await new Promise(done => process.stdout.write(text, done))) {
    console.error('Nobody reads stdout, so the next call was not sent.');
    process.exit(1);
  }
  process.stdout.off('error', reported);
}
