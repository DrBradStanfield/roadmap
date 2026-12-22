// Call before rendering if the upload window must mount on the first render.
// The page shares load state, so later tests in the file find it ready.
import { act } from '@testing-library/react';
import { sendUploadLoad } from '../lib/upload-loader';
import { importUpload } from '../upload-import';

export async function loadUploadWindow(): Promise<void> {
  await act(async () => {
    sendUploadLoad({ type: 'intent' });
    await importUpload(0);
  });
}
