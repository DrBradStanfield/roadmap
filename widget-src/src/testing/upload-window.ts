// Test support: the upload window's code is a lazy chunk the page loads on an upload control's intent or press
// (lib/upload-loader.ts, US-12 AC34). A test that needs the window mounted from the first render, as it always was
// before, loads it first; the load state is the page's, so later tests in the file find it ready. Imported by tests only.
import { act } from '@testing-library/react';
import { sendUploadLoad } from '../lib/upload-loader';
import { importUpload } from '../upload-import';

export async function loadUploadWindow(): Promise<void> {
  await act(async () => {
    sendUploadLoad({ type: 'intent' });
    await importUpload(0);
  });
}
