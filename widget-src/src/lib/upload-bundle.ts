import * as upload from '../upload-entry';
import type { HealthUploadAPI } from '../upload-entry';

/** The upload engine (upload-entry.ts). It shares the upload window's lazy chunk (upload-import.ts), so it is here
 *  whenever the flow runs; read through this one call, so tests stand in for it in one place (testing/upload-stub.ts). */
export const uploadBundle = (): HealthUploadAPI => upload;
