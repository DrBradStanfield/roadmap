export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Supabase's query builder is a thenable, not a Promise.
export function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

export function utcNowParts(now: Date = new Date()): { hour: number; dateStr: string } {
  return { hour: now.getUTCHours(), dateStr: now.toISOString().slice(0, 10) };
}

const NZ_TIMEZONE = 'Pacific/Auckland';

// Both hour and date follow NZ wall time so lock_date changes at NZ midnight.
// A catch-up run and the next morning's run can share a UTC date.
export function nzNowParts(now: Date = new Date()): { hour: number; dateStr: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: NZ_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)!.value;
  // Intl can emit hour '24' at midnight in some locales.
  const hourRaw = parseInt(get('hour'), 10);
  return {
    hour: hourRaw === 24 ? 0 : hourRaw,
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
  };
}
