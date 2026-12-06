// Test support: the upload engine a test stands in for lib/upload-bundle.ts (the real one is the lazy chunk's
// upload-entry.ts). A test mocks that module with this one, `vi.mock('../lib/upload-bundle', () =>
// import('../testing/upload-stub'))`, and sets `uploadStub.api`. Imported by tests only.
import type { HealthUploadAPI } from '../upload-entry';
import { UPLOAD_ENGINE } from './upload-engine';

export const uploadStub: { api?: object } = {};

/** The engine is always there in the real chunk; a test that stands in no readers still gets the shared engine. */
export const uploadBundle = (): HealthUploadAPI => (uploadStub.api ?? UPLOAD_ENGINE) as HealthUploadAPI;
