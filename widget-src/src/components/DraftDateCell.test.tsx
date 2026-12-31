// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DraftDateCell } from './DraftDateCell';

afterEach(cleanup);

describe('DraftDateCell', () => {
  it('a known day is prefilled', () => {
    const view = render(<DraftDateCell date="2024-06-12" onChange={() => {}} ariaLabel="Pick" />);
    expect((view.getByLabelText('Pick') as HTMLInputElement).value).toBe('2024-06-12');
    expect(view.container.textContent).toContain("12 Jun'24");
  });

  it('is one element, so a matrix column stays one flex child', () => {
    const view = render(<DraftDateCell date="2024-06-12" onChange={() => {}} />);
    expect(view.container.children).toHaveLength(1);
  });
});
