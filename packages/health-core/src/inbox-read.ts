import type { InboxPorts } from './inbox-session';

type Read = Awaited<ReturnType<InboxPorts['read']>>;

/** One answer, whichever comes first: the read, its time limit or the end of consent. `cancel` runs after the answer is settled. */
export function inboxRead({ current, timeoutMs, hidden }: { current: () => boolean; timeoutMs: number; hidden: () => boolean },
  work: (wanted: () => boolean) => Promise<Read>, cancel: () => void): { answer: Promise<Read>; drop: () => void } {
  let settle!: (read: Read | Promise<never>) => void;
  let open = true;
  let limit: ReturnType<typeof setTimeout>, watch: ReturnType<typeof setTimeout>;
  const answer = new Promise<Read>(resolve => {
    settle = read => {
      if (!open) return;
      open = false;
      clearTimeout(limit);
      clearTimeout(watch);
      resolve(read);
    };
  });
  const stop = (failure: 'dropped' | 'timeout') => {
    if (!open) return;
    settle({ failure });
    cancel();
  };
  const wanted = () => {
    if (open && !current()) stop('dropped');
    return open;
  };
  // An app in the background can be frozen while the clock runs, so its timeout says nothing about the file.
  limit = setTimeout(() => stop(hidden() ? 'dropped' : 'timeout'), timeoutMs);
  const look = () => { if (wanted()) watch = setTimeout(look, 100); };
  watch = setTimeout(look, 100);
  work(wanted).then(read => { if (wanted()) settle(read); }, error => { if (open) settle(Promise.reject(error)); });
  return { answer, drop: () => stop('dropped') };
}
