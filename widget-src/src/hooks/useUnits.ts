// A matrix draft cell saved without a unit was typed in this device's starting unit,
// before the record's units applied.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { HealthInputs } from '@roadmap/health-core/types';
import { FIELD_METRIC_MAP } from '@roadmap/health-core/mappings';
import { type MetricType, type UnitSystem } from '@roadmap/health-core/units';
import { detectUnitSystem } from '@roadmap/health-core/units-locale';
import { getJson, loadUnitPreference, safeRemoveItem, safeSetItem, saveUnitPreference } from '../lib/storage';
import { heldUnits, opposite, pendingUnits, seenUnits, transition, type Units, type UnitsEvent } from '@roadmap/health-core/units-machine';

import { UNIT_OVERRIDES_KEY } from '../lib/browser-keys';

function loadUnitOverrides(): Record<string, UnitSystem> {
  const stored = getJson<unknown>(UNIT_OVERRIDES_KEY);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored).filter(([, us]) => us === 'si' || us === 'conventional'));
}

const systemOf = (value: unknown): UnitSystem | undefined => (value === 'si' || value === 'conventional' ? value : undefined);
// Re-read hand-typed matrix cells in `from`.
export type UnitSwitchListener = (from: UnitSystem, to: UnitSystem) => void;

export function useUnits(setInputs: Dispatch<SetStateAction<Partial<HealthInputs>>>, rootRef: RefObject<HTMLElement | null>) {
  const [start] = useState(() => ({ system: loadUnitPreference() ?? detectUnitSystem(), overrides: loadUnitOverrides() }));
  const startUnitOf = useCallback((field: string) => start.overrides[field] ?? start.system, [start]);
  const [units, setUnits] = useState<Units>({ mode: 'following', shown: start.system });
  // Listeners read this copy between renders.
  const machine = useRef(units);

  const [unitOverrides, setUnitOverrides] = useState(start.overrides);
  // Read overrides synchronously so two sets in one tick both land.
  const overrides = useRef(start.overrides);
  const [switchListeners] = useState(() => new Set<UnitSwitchListener>());

  const typing = useCallback(() => {
    const active = document.activeElement;
    return !!active && !!rootRef.current?.contains(active) && active.matches('input, select, textarea');
  }, [rootRef]);

  const dispatch = useCallback((event: UnitsEvent) => {
    const { state, effects } = transition(machine.current, event);
    if (state !== machine.current) { machine.current = state; setUnits(state); }
    for (const effect of effects) {
      if (effect.type === 'apply') saveUnitPreference(effect.system);
      else if (effect.type === 'leaveNextFrame') requestAnimationFrame(() => dispatch({ type: 'left', typing: typing() }));
      else {
        const { from, to } = effect;
        for (const listener of switchListeners) listener(from, to);
        saveUnitPreference(to);
        setInputs(prev => ({ ...prev, unitSystem: to }));
        overrides.current = {};
        setUnitOverrides({});
        safeRemoveItem(UNIT_OVERRIDES_KEY);
      }
    }
  }, [typing, setInputs, switchListeners]);

  // Keep the chosen unit while the record's units are held, even if it matches the system shown.
  // The record's units apply a frame later.
  const setFieldUnit = useCallback((field: string, to: UnitSystem) => {
    const state = machine.current;
    const from = overrides.current[field] ?? seenUnits(state);
    const next = { ...overrides.current, [field]: to };
    if (to === state.shown && !heldUnits(state)) delete next[field];
    overrides.current = next;
    setUnitOverrides(next);
    safeSetItem(UNIT_OVERRIDES_KEY, JSON.stringify(next));
    return { from, to };
  }, []);
  const handleToggleFieldUnit = useCallback((field: string) => setFieldUnit(field, opposite(overrides.current[field] ?? seenUnits(machine.current))), [setFieldUnit]);

  // Only Lp(a)'s three-unit control reads its old two-way override.
  const metricUnitOverrides = useMemo(() => {
    const m: Partial<Record<MetricType, UnitSystem>> = {};
    for (const [field, fieldUs] of Object.entries(unitOverrides)) {
      const metric = FIELD_METRIC_MAP[field];
      if (metric && metric !== 'lpa') m[metric] = fieldUs;
    }
    return Object.keys(m).length > 0 ? m : undefined;
  }, [unitOverrides]);

  // Let the row's handler read the unit the person saw before the click bubbles to the document.
  // During focusout, focus can be on the body even when moving to another field.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const control = (target: EventTarget | null) => (target instanceof Element && root.contains(target) ? target.closest('[data-unit-control]') : null);
    const cancel = () => dispatch({ type: 'cancelled', typing: typing() });
    const onPointerDown = (e: PointerEvent) => { if (control(e.target)) dispatch({ type: 'pointed' }); else cancel(); };
    const onFocusIn = (e: FocusEvent) => { if (!control(e.target)) cancel(); };
    const onClick = (e: MouseEvent) => {
      const pressed = control(e.target);
      if (pressed) dispatch({ type: 'clicked', control: pressed.getAttribute('data-unit-control') === 'all' ? 'all' : 'row' });
      else cancel();
    };
    const onFocusOut = () => requestAnimationFrame(() => dispatch({ type: 'left', typing: typing() }));
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('click', onClick);
    root.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointercancel', cancel, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('click', onClick);
      root.removeEventListener('focusout', onFocusOut);
    };
  }, [rootRef, dispatch, typing]);

  // A focused field can unmount without sending focusout.
  const holding = units.mode === 'holding';
  useEffect(() => {
    const root = rootRef.current;
    if (!holding || !root) return;
    let field = document.activeElement;
    const onFocusIn = (e: FocusEvent) => { field = e.target as Element; };
    const observer = new MutationObserver(() => { if (field && !field.isConnected) dispatch({ type: 'left', typing: typing() }); });
    observer.observe(root, { childList: true, subtree: true });
    root.addEventListener('focusin', onFocusIn);
    return () => { observer.disconnect(); root.removeEventListener('focusin', onFocusIn); };
  }, [holding, rootRef, dispatch, typing]);

  const onSwitch = useCallback((listener: UnitSwitchListener) => {
    switchListeners.add(listener);
    return () => { switchListeners.delete(listener); };
  }, [switchListeners]);

  const record = useMemo(() => ({
    shown: (system: unknown) => dispatch({ type: 'shown', system: systemOf(system) }),
    offered: (system: unknown) => dispatch({ type: 'offered', system: systemOf(system), typing: typing() }),
    saved: (system: unknown) => dispatch({ type: 'saved', system: systemOf(system) }),
    erased: () => dispatch({ type: 'erased' }),
    // This tab's switch that profile save has yet to write. It holds another writer's change.
    pending: () => pendingUnits(machine.current),
  }), [dispatch, typing]);

  return { unitSystem: units.shown, unitOverrides, startUnitOf, metricUnitOverrides, handleToggleFieldUnit, setFieldUnit, onSwitch, record };
}
