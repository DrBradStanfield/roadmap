// @vitest-environment jsdom
/**
 * US-02 AC17: the vitals table refuses half a blood pressure where the person
 * can see it. One half typed and a commit attempted (Enter, or leaving the
 * table) shows "A blood pressure needs both numbers." on the pair, marks both
 * halves invalid, and saves nothing. Moving from one half to the other is not
 * a commit, so nothing is flagged early. Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PRESSURE_NEEDS_BOTH } from '@roadmap/health-core/pressure-halves';
import type { Refused, SaveTask } from '../lib/matrix-save';
import { noteDevicePage } from '../lib/storage';
import { StartingInfoVitals } from './StartingInfoVitals';

noteDevicePage();
afterEach(() => { cleanup(); localStorage.clear(); });

function renderVitals() {
  const onSave = vi.fn(async (_tasks: SaveTask[]): Promise<Refused> => new Map());
  const view = render(
    <div>
      <StartingInfoVitals vitalsHistory={[]} unitSystem="si" onSave={onSave} onCorrectValue={vi.fn()} formStage={4}
        plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }} unitOverrides={{}} onToggleFieldUnit={() => {}}/>
      <button type="button">Outside</button>
    </div>,
  );
  const draft = view.container.querySelector('.bt-cell-draft .bt-vitals-bp-inputs')!.parentElement as HTMLElement;
  const [sys, dia] = [...draft.querySelectorAll('input')];
  const shown = () => [...draft.querySelectorAll('.bt-input-error-text')].map(e => e.textContent);
  return { view, onSave, sys, dia, shown };
}

describe('US-02 AC17: half a blood pressure in the vitals table', () => {
  it('Enter on one half shows the sentence on the pair, both halves invalid, and saves nothing', async () => {
    const { onSave, sys, dia, shown } = renderVitals();
    fireEvent.pointerDown(sys);
    fireEvent.change(sys, { target: { value: '128' } });
    // Still typing: moving to the other half flags nothing.
    fireEvent.blur(sys);
    fireEvent.focus(dia);
    expect(shown()).toEqual([]);
    expect(sys.getAttribute('aria-invalid')).toBe('false');
    fireEvent.keyDown(dia, { key: 'Enter' });
    await vi.waitFor(() => expect(shown()).toEqual([PRESSURE_NEEDS_BOTH]));
    expect(sys.getAttribute('aria-invalid')).toBe('true');
    expect(dia.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(dia.getAttribute('aria-describedby')!)?.textContent).toBe(PRESSURE_NEEDS_BOTH);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('leaving the table with only the bottom number typed shows the sentence and saves nothing', async () => {
    const { view, onSave, dia, shown } = renderVitals();
    fireEvent.pointerDown(dia);
    fireEvent.change(dia, { target: { value: '82' } });
    view.getByRole('button', { name: 'Outside' }).focus();
    await vi.waitFor(() => expect(shown()).toEqual([PRESSURE_NEEDS_BOTH]));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('typing the other half clears the sentence, and the pair then saves', async () => {
    const { onSave, sys, dia, shown } = renderVitals();
    fireEvent.pointerDown(sys);
    fireEvent.change(sys, { target: { value: '128' } });
    fireEvent.keyDown(sys, { key: 'Enter' });
    await vi.waitFor(() => expect(shown()).toEqual([PRESSURE_NEEDS_BOTH]));
    fireEvent.change(dia, { target: { value: '82' } });
    expect(shown()).toEqual([]);
    fireEvent.keyDown(dia, { key: 'Enter' });
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject([{ values: { systolic_bp: 128, diastolic_bp: 82 } }]);
  });
});
