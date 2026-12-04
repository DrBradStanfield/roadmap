// The shared upload's five sync doors as the app calls them (bundle.ts, US-25 AC50, I-10 step 3):
// through the envelope, answering the value's text, or the failure as JSON text, so a test reads a
// refusal's kind, reason and words as the app does.
import { answeredText, answeredTextLater } from './bundle.test-helpers';
import type * as entry from './entry';

const viaEnvelope = <D extends (...a: never[]) => string>(name: string) => (...args: Parameters<D>): string => answeredText(name, ...args);

/** The Save, a Promise door, as the app calls it (US-25 AC51). */
export const uploadSaveJson = (...args: Parameters<typeof entry.uploadSaveJson>): Promise<string> => answeredTextLater('uploadSaveJson', ...args);

export const uploadStartJson = viaEnvelope<typeof entry.uploadStartJson>('uploadStartJson');
export const uploadStepJson = viaEnvelope<typeof entry.uploadStepJson>('uploadStepJson');
export const uploadViewJson = viaEnvelope<typeof entry.uploadViewJson>('uploadViewJson');
export const uploadSavePlanJson = viaEnvelope<typeof entry.uploadSavePlanJson>('uploadSavePlanJson');
export const uploadUsageJson = viaEnvelope<typeof entry.uploadUsageJson>('uploadUsageJson');
