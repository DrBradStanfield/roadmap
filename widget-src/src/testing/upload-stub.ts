import type { HealthUploadAPI } from '../upload-entry';
import { UPLOAD_ENGINE } from './upload-engine';

export const uploadStub: { api?: object } = {};

// The real chunk always includes the engine. Keep it available when a test stubs no readers.
export const uploadBundle = (): HealthUploadAPI => (uploadStub.api ?? UPLOAD_ENGINE) as HealthUploadAPI;
