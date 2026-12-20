// My health's section list on desktop (US-62 AC27, Brad 2026-11-06): the
// sections the page holds, in order, sticky beside them; the one being read
// is marked (aria-current).
// Not drawn on a phone, where the three jump pills stay (iPhone parity; no room for more, US-62 AC33).
import { useEffect, useReducer } from 'react';
import { observeVisibility } from '../lib/observe-visibility';
import { useIsMobile } from '../lib/useIsMobile';

interface NavTopic { id: string; title: string }

/** The heading a section is reached by: `mh-topic-<id>`, TopicHeading's id. */
const headingOf = (id: string) => document.getElementById(`mh-topic-${id}`);

/** The line near the top a heading must pass to make its section the one being read. */
const readingLine = () => Math.min(160, window.innerHeight * 0.3);

/** The section being read: the last whose heading has passed the reading line. */
function currentTopic(topics: NavTopic[]): string | undefined {
  const line = readingLine();
  let current = topics[0]?.id;
  for (const t of topics) {
    const heading = headingOf(t.id);
    if (heading && heading.getBoundingClientRect().top <= line) current = t.id;
  }
  return current;
}

type NavState = { mode: 'following'; id?: string } | { mode: 'going-to'; id: string };
type NavEvent = { kind: 'jump'; id: string } | { kind: 'read' | 'resume'; id?: string };

export function transition(state: NavState, event: NavEvent): NavState {
  if (event.kind === 'jump') return { mode: 'going-to', id: event.id };
  if (event.kind === 'read' && state.mode === 'going-to') return state;
  if (state.mode === 'following' && state.id === event.id) return state;
  return { mode: 'following', id: event.id };
}

export function SectionNav({ topics, onJump, tableShown }: { tableShown?: boolean; topics: NavTopic[]; onJump: (id: string) => void }) {
  const [state, dispatch] = useReducer(transition, { mode: 'following', id: topics[0]?.id });
  const active = state.id;
  const isMobile = useIsMobile();
  const key = topics.map(t => t.id).join(' ');
  // A heading crossing the band near the top of the screen (the viewport, whatever element
  // scrolls: the storefront's theme scrolls a wrapper) re-reads which section is being read.
  // Desktop only: a phone shows the pills, and its list does no work.
  useEffect(() => {
    if (isMobile) return;
    const update = () => dispatch({ kind: 'read', id: currentTopic(topics) });
    update();
    // A long scroll can skip the observer band entirely. Capture wrapper scrolls too.
    let frame: number | undefined;
    const schedule = () => {
      frame ??= window.requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    };
    const stops = topics.flatMap(t => {
      const heading = headingOf(t.id);
      // The band ends at the reading line, so a heading fires as it crosses it, not short of it.
      const rootMargin = `0px 0px ${-Math.round(window.innerHeight - readingLine())}px 0px`;
      return heading ? [observeVisibility(heading, schedule, { rootMargin })] : [];
    });
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      for (const stop of stops) stop();
    };
  }, [key, isMobile, tableShown]);
  useEffect(() => {
    if (state.mode !== 'going-to') return;
    const resume = () => dispatch({ kind: 'resume', id: currentTopic(topics) });
    if (isMobile || !topics.some(t => t.id === state.id)) return resume();

    // No movement means no scrollend. Once movement starts, trust native scrollend
    // or wait for a quiet interval on older browsers.
    let settle = window.setTimeout(resume, 150);
    const scrolling = () => {
      window.clearTimeout(settle);
      if (document.onscrollend === undefined) settle = window.setTimeout(resume, 150);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) resume();
    };
    const events = ['scrollend', 'wheel', 'touchmove', 'pointerdown'];
    for (const name of events) window.addEventListener(name, resume, true);
    window.addEventListener('keydown', keyDown, true);
    window.addEventListener('scroll', scrolling, true);
    return () => {
      window.clearTimeout(settle);
      for (const name of events) window.removeEventListener(name, resume, true);
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('scroll', scrolling, true);
    };
  }, [state, key, isMobile]);
  if (isMobile) return null;
  return (
    <nav className="mh-nav no-print" aria-label="My health sections">
      <ul className="mh-nav-list">
        {topics.map(t => (
          <li key={t.id}>
            <a
              href={`#mh-topic-${t.id}`}
              className={`mh-nav-link${active === t.id ? ' mh-nav-link--active' : ''}`}
              aria-current={active === t.id ? 'location' : undefined}
              onClick={e => { e.preventDefault(); dispatch({ kind: 'jump', id: t.id }); onJump(t.id); }}
            >
              <span className="mh-nav-title">{t.title}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
