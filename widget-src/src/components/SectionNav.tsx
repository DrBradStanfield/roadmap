import { useEffect, useReducer } from 'react';
import { observeVisibility } from '../lib/observe-visibility';
import { useIsMobile } from '../lib/useIsMobile';

// Supply topics in page order. TopicHeading must use mh-topic-<id> for each heading.
interface NavTopic { id: string; title: string }

const headingOf = (id: string) => document.getElementById(`mh-topic-${id}`);

const readingLine = () => Math.min(160, window.innerHeight * 0.3);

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
  useEffect(() => {
    if (isMobile) return;
    const update = () => dispatch({ kind: 'read', id: currentTopic(topics) });
    update();
    // The storefront theme scrolls a wrapper. Fast scrolls can skip the observer band.
    let frame: number | undefined;
    const schedule = () => {
      frame ??= window.requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    };
    const stops = topics.flatMap(t => {
      const heading = headingOf(t.id);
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
