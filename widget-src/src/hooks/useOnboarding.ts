import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { opensFullForm, type FormStage, type RecordHoldings } from '@roadmap/health-core/mappings';
import { ONBOARDING_STEPS } from '@roadmap/health-core/product-events';
import { trackProductEvent } from '../lib/server-api';
import { safeGetItem, safeSetItem } from '../lib/storage';

// This browser dismissed “Your plan is ready.” Never store this flag in the record.
import { PLAN_READY_SEEN_KEY } from '../lib/browser-keys';
const planReadySeen = (): boolean => safeGetItem(PLAN_READY_SEEN_KEY) === '1';

// The landing is the jump to My health after the last answer in this tab.
// While awaiting it, remember a settled field until all four answers hold again.
export type LandingField = 'weightKg' | 'birthYear';
export type Landing =
  | { kind: 'open'; lands: LandingField | null; settled: boolean }
  | { kind: 'awaiting'; field: LandingField; settled: boolean }
  | { kind: 'spent' };
export type LandingEvent =
  | { type: 'answered'; lands: LandingField | null }
  | { type: 'settled'; complete: boolean } // Whether all four answers hold when this fires.
  | { type: 'ended' }
  | { type: 'completed' } // The four answers hold again after a dip.
  | { type: 'left' } // Focus left the field or it unmounted with focus.
  | { type: 'foreign' }; // A change this tab did not make.

const SPENT: Landing = { kind: 'spent' };
export function transition(s: Landing, e: LandingEvent): { next: Landing; land: boolean } {
  const to = (next: Landing, land = false) => ({ next, land });
  if (s.kind === 'open') {
    if (e.type === 'answered') return to({ kind: 'open', lands: e.lands, settled: false });
    if (e.type === 'settled') return to({ ...s, settled: s.lands !== null || s.settled });
    if (e.type === 'ended') return s.lands && s.settled ? to(SPENT, true) : to(s.lands ? { kind: 'awaiting', field: s.lands, settled: false } : SPENT);
    return to(e.type === 'completed' ? s : { kind: 'open', lands: null, settled: false });
  }
  if (s.kind === 'awaiting') {
    if (e.type === 'answered') return to(e.lands ? { kind: 'awaiting', field: e.lands, settled: false } : SPENT);
    if (e.type === 'settled') return e.complete ? to(SPENT, true) : to({ ...s, settled: true });
    if (e.type === 'completed' && s.settled) return to(SPENT, true);
    return to(e.type === 'left' ? SPENT : s);
  }
  return to(s);
}

export const waitsOn = (s: Landing, field: LandingField): boolean =>
  (s.kind === 'open' && s.lands === field && !s.settled) || (s.kind === 'awaiting' && s.field === field);

// `reached` is the highest stage shown. `opened` is the first stage shown.
// The full form stays open until erase, even if the document that opened it is deleted.
interface RecordOnboarding {
  erase: string;
  epoch: number;
  reached: FormStage;
  opened: FormStage;
  fullForm: boolean;
  answered: boolean;
  // The stage the step count last saw.
  counted: FormStage;
  // All four answers held at the last commit.
  complete: boolean;
  landing: Landing;
}

export interface Onboarding {
  reached: FormStage;
  epoch: number;
  fullForm: boolean;
  aboutYouLow: boolean;
  planReady: boolean;
  // Pass the landing field typed in, or null for other answers.
  answered: (lands: LandingField | null) => void;
  chatWeight: (stepOpen: boolean) => void;
  rested: () => void;
  left: () => void;
  // Use `spend` after a refused save. Another writer's change spares a pending landing.
  clearAnswered: (spend?: boolean) => void;
  // Returns whether About you moves low so the caller can measure first.
  profileLeft: () => boolean;
  dismissPlanReady: () => void;
}

export interface PanelOnboarding extends Pick<Onboarding, 'reached' | 'fullForm' | 'aboutYouLow'> {
  // First missing answer is 1 for height and weight, 2 for sex, 3 for birth date, 4 for none.
  stage: FormStage;
  profileLeft?: Onboarding['profileLeft'];
  // Pass null for a past day's weight.
  answered?: (field: LandingField | null) => void;
  rested?: Onboarding['rested'];
  left?: Onboarding['left'];
}

// React fires no blur on unmount. It detaches the ref while focus is still visible.
export function useLeaveField(left?: () => void): (el: HTMLInputElement | null) => void {
  const node = useRef<HTMLInputElement | null>(null);
  const leave = useRef(left);
  leave.current = left;
  const onBlur = useRef(() => leave.current?.()).current;
  return useCallback((el: HTMLInputElement | null) => {
    const was = node.current;
    was?.removeEventListener('blur', onBlur);
    if (!el && was && was === document.activeElement) onBlur();
    el?.addEventListener('blur', onBlur);
    node.current = el;
  }, [onBlur]);
}

export function useOnboarding(stage: FormStage, holdings: RecordHoldings, loaded: boolean, erase: string, land: () => void): Onboarding {
  const ref = useRef<RecordOnboarding | null>(null);
  const was = ref.current;
  if (!was || was.erase !== erase) {
    ref.current = { erase, epoch: (was?.epoch ?? 0) + 1, reached: stage, opened: stage, fullForm: false, answered: false, counted: stage, complete: stage === 4, landing: { kind: 'open', lands: null, settled: false } };
  } else if (stage > was.reached) was.reached = stage;
  const now = ref.current!;
  now.fullForm ||= opensFullForm(now.reached, holdings);
  const { epoch, reached, opened, fullForm } = now;

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const landRef = useRef(land);
  landRef.current = land;
  // Jump on the next frame only for the record still shown.
  const send = useCallback((rec: RecordOnboarding, event: LandingEvent) => {
    const { next, land: jump } = transition(rec.landing, event);
    rec.landing = next;
    if (jump) requestAnimationFrame(() => { if (ref.current === rec) landRef.current(); });
  }, []);

  const [planReadyFor, setPlanReadyFor] = useState<number | null>(null);
  const [movedLow, setMovedLow] = useState<number | null>(null);
  const low = useRef(false);
  low.current = opened === 4 || movedLow === epoch;

  useLayoutEffect(() => {
    const rec = ref.current!;
    const wasComplete = rec.complete;
    rec.complete = stageRef.current === 4;
    if (rec.complete && !wasComplete) send(rec, { type: 'completed' });
    const from = rec.counted;
    rec.counted = rec.reached;
    if (rec.reached <= from || !rec.answered || !loaded) return;
    rec.answered = false;
    // Send only the step asked, never its answer or later steps the record already held.
    trackProductEvent('onboarding_step', { step: ONBOARDING_STEPS[from - 1] });
    if (rec.reached === 4) {
      send(rec, { type: 'ended' });
      trackProductEvent('onboarding_done');
      if (!planReadySeen()) setPlanReadyFor(rec.epoch);
    }
  });

  const answered = useCallback((lands: LandingField | null) => {
    const rec = ref.current!;
    rec.answered = true;
    send(rec, { type: 'answered', lands });
  }, [send]);
  const chatWeight = useCallback((stepOpen: boolean) => {
    if (stepOpen || waitsOn(ref.current!.landing, 'weightKg')) answered(null);
  }, [answered]);
  const rested = useCallback(() => send(ref.current!, { type: 'settled', complete: stageRef.current === 4 }), [send]);
  const left = useCallback(() => send(ref.current!, { type: 'left' }), [send]);
  const clearAnswered = useCallback((spend = false) => {
    const rec = ref.current!;
    rec.answered = false;
    send(rec, { type: spend ? 'left' : 'foreign' });
  }, [send]);
  const profileLeft = useCallback(() => {
    if (stageRef.current !== 4 || low.current) return false;
    low.current = true;
    setMovedLow(ref.current!.epoch);
    return true;
  }, []);
  const dismissPlanReady = useCallback(() => {
    trackProductEvent('plan_ready_dismissed');
    safeSetItem(PLAN_READY_SEEN_KEY, '1'); // In private mode the dismissal may last only for this visit.
    setPlanReadyFor(null);
  }, []);

  return {
    reached, epoch, fullForm,
    aboutYouLow: low.current,
    planReady: planReadyFor === epoch,
    answered, chatWeight, rested, left, clearAnswered, profileLeft, dismissPlanReady,
  };
}
