import { afterEach, describe, expect, it, vi } from 'vitest';
import * as layout from '../src/health-layout';
import { buildRecordScreen } from '../src/record-screen';
import * as inputs from '../src/plan-inputs';
import { eraseIdentityOf } from '../src/erase-identity';
import { createEmptyFile } from '../src/roadmap-file';
import { placeQuestionCards } from '../src/library/question-cards';
import { myData } from '../src/record-rows';
import { phonePlanRows } from '../src/record-plan-rows';
import { TOPICS } from '../src/plan-sections';
import { screeningHistories } from '../src/record-screening-history';
import { screeningResultQuestions, screeningResults } from '../src/screening-test-sheet';
import { idOf, readView } from '../../../ios/engine/my-data';
import { documentShelf } from '../../../ios/engine/documents';
import { screenCallers } from './record-screen.test-helpers';

const now = '2026-11-01T01:00:00.000Z';
const device = 'screen-errors';
afterEach(() => vi.restoreAllMocks());

it('US-83 AC7 returns the original screen when layout construction throws', () => {
  const file = createEmptyFile({ deviceId: device, now });
  const options = { idOf, documentShelf };
  const original = buildRecordScreen(file, now, {}, options);
  const draw = vi.spyOn(layout, 'healthLayout').mockImplementation(() => { throw new Error('forced'); });
  expect(buildRecordScreen(file, now, {}, { ...options, includeLayout: true })).toStrictEqual(original);
  expect(draw).toHaveBeenCalledOnce();
});

describe.each(screenCallers(now, device))('$name', ({ name, draw }) => {
  it.each(['derivePlanInputs', 'derivePlanLabs'] as const)('keeps My data when %s throws', (step) => {
    const record = createEmptyFile({ deviceId: device, now });
    record.profile.heightCm = 180;
    const json = JSON.stringify(record);
    const file = readView(json, now, device);
    vi.spyOn(inputs, step).mockImplementation(() => { throw new Error('forced'); });
    const rows = myData(file, now, {});
    const expected = {
      myData: {
        ...rows, firstDue: undefined, testDates: {}, documents: documentShelf(file), screeningHistory: screeningHistories(file),
        screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(), topicLabels: TOPICS,
        planRows: phonePlanRows(rows, [], idOf),
      },
      plan: {
        error: 'Error: forced', planError: false,
        ...(step === 'derivePlanLabs' && { questions: placeQuestionCards(() => [], false) }),
      },
    };
    expect(draw(json)).toStrictEqual(name === 'screenJson' ? { erase: eraseIdentityOf(file), ...JSON.parse(JSON.stringify(expected)) } : expected);
  });

  it('skips labs without usable height', () => {
    const labs = vi.spyOn(inputs, 'derivePlanLabs').mockImplementation(() => { throw new Error('forced'); });
    const answer = draw(JSON.stringify(createEmptyFile({ deviceId: device, now })));
    expect(answer.plan).toMatchObject({ error: 'PlanError: This record has no usable height', planError: true });
    expect(labs).not.toHaveBeenCalled();
  });
});
