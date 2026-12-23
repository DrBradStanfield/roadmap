import { answeredText, answeredTextLater } from './bundle.test-helpers';
import type * as entry from './entry';

// The returned string is the value's text or the failure as JSON text.
const viaEnvelope = <D extends (...a: never[]) => string>(name: string) => (...args: Parameters<D>): string => answeredText(name, ...args);

export const uploadSaveJson = (...args: Parameters<typeof entry.uploadSaveJson>): Promise<string> => answeredTextLater('uploadSaveJson', ...args);

export const uploadStartJson = viaEnvelope<typeof entry.uploadStartJson>('uploadStartJson');
export const uploadStepJson = viaEnvelope<typeof entry.uploadStepJson>('uploadStepJson');
export const uploadViewJson = viaEnvelope<typeof entry.uploadViewJson>('uploadViewJson');
export const uploadSavePlanJson = viaEnvelope<typeof entry.uploadSavePlanJson>('uploadSavePlanJson');
export const uploadUsageJson = viaEnvelope<typeof entry.uploadUsageJson>('uploadUsageJson');
