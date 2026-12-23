import { useState } from 'react';

// Settle on blur or Enter even if more typing could bring the value into range.
// Pass the displayed text to waits so a changed value after a unit switch is judged at once.
export function useRangeWait() {
  const [held, setHeld] = useState<{ key: string; text: string } | null>(null);
  return {
    typed: (key: string, text: string, couldFit: boolean) => setHeld(couldFit ? { key, text } : null),
    settle: () => setHeld(null),
    waits: (key: string, text?: string) => held?.key === key && (text === undefined || text === held.text),
  };
}
