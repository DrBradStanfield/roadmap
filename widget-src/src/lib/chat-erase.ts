// No runtime imports. The production widget must not pull in the storage stack via chat-api.ts.
let erasesBegun = 0;
let recordErase = (): string => '';

export function setChatEraseReader(read: () => string): void {
  recordErase = read;
}

// Call as an erase starts, before any of its steps.
export function eraseBegan(): void {
  erasesBegun += 1;
}

// Save a reply only if this value hasn't changed since the question was asked.
// Local erases count immediately. Remote erases count once read from the record.
export function chatAskedUnder(): string {
  return `${erasesBegun}:${recordErase()}`;
}

// The conversation stamp uses only the record's erase identity.
// With no record read, this is undefined.
export function recordEraseIn(asked: string): string | undefined {
  return asked.slice(asked.indexOf(':') + 1) || undefined;
}
