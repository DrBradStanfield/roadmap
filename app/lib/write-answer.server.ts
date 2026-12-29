export async function writeAnswer<T extends { status?: number }>(request: PromiseLike<T>, message = 'Write not confirmed'): Promise<T> {
  const answer = await Promise.resolve(request).catch((error: unknown) => {
    const response = error instanceof Error && 'response' in error ? error.response : error;
    const status = response instanceof Response ? response.status
      : response && typeof response === 'object' && 'code' in response ? response.code : undefined;
    if (typeof status === 'number' && status > 0 && status < 500 && status !== 408) throw error;
    return null;
  });
  if (!answer || answer.status === 0 || answer.status === 408 || (answer.status ?? 0) >= 500) throw new Error(message, { cause: 'unconfirmed-write' });
  return answer;
}

export function missingAnswer(): never {
  throw new Error('Write not confirmed', { cause: 'unconfirmed-write' });
}

export function unconfirmed(error: unknown): boolean {
  return error instanceof Error && error.cause === 'unconfirmed-write';
}
