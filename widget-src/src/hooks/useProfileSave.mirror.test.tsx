// @vitest-environment jsdom
/**
 * US-34 AC11, AC8: a profile save writes the chat mirror through the one
 * writer; a malformed stored mirror never stops the save from settling, so a
 * held change is still released. Real mirror storage; the store is a stub.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, useRef, useState } from 'react';
import { renderHook } from '@testing-library/react';
import type { HealthInputs } from '@roadmap/health-core/types';

vi.mock('../lib/roadmap-data', () => ({
  getBackendKind: () => 'cloud',
  getEraseIdentity: () => '[0,null]',
  getShownErase: () => 'e1',
  saveChangedMeasurements: async () => ({ ok: true }),
  loadLatestMeasurementsSync: () => null,
  loadLabValuesSync: () => [],
  loadAllHistorySync: () => [],
}));

import { useProfileSave } from './useProfileSave';
import { saveGuestMirror } from '../testing/guest-mirror';
import { loadGuestInputs, MIRROR_KEY } from '../lib/storage';

afterEach(() => { localStorage.clear(); });

describe('US-34 AC11: a malformed stored mirror', () => {
  it.each(['[0,null]', '[1,null]'])('US-34 AC10: a save under %s settles and publishes only for the current erase', async erase => {
    saveGuestMirror({ heightCm: 175 }, [], [], []);
    if (erase === '[0,null]') localStorage.setItem(MIRROR_KEY, JSON.stringify({ inputs: { sex: 'male' }, medications: [], screenings: [null] }));
    const settled = vi.fn();
    const view = renderHook(() => {
      const [inputs, setInputs] = useState<Partial<HealthInputs>>({});
      const inputsRef = useRef(inputs);
      inputsRef.current = inputs;
      const save = useProfileSave({ inputs, inputsRef, setInputs, loaded: true, onSettled: settled, writeRefused: vi.fn(),
        units: { pending: () => undefined, saved: vi.fn() } });
      return { save, setInputs };
    });
    act(() => view.result.current.setInputs({ heightCm: 180 }));
    let saved: unknown;
    await act(async () => { saved = await view.result.current.save.flushProfile(erase); });
    expect(saved).toBe(true);
    expect(settled).toHaveBeenCalled();
    expect(loadGuestInputs()?.heightCm).toBe(erase === '[0,null]' ? 180 : 175);
  });
});
