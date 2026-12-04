import type { HealthUploadAPI } from '../upload-entry';
import { HOST_ROOT, resolveUploadUrl } from './host-page';

/** A loader for the upload bundle (upload-entry.ts), added lazily on first use.
 *  Each loader caches its promise, which prevents duplicate script injection.
 *  The browser keeps a module's failed fetch, so each attempt after a failure asks
 *  under a new URL, `?retry=<failures>` (US-12 AC33). */
export function createUploadBundleLoader(): () => Promise<HealthUploadAPI> {
  let loadPromise: Promise<HealthUploadAPI> | null = null;
  let failures = 0;
  return () => {
    if (window.HealthUpload) return Promise.resolve(window.HealthUpload);
    if (loadPromise) return loadPromise;

    const src = resolveUploadUrl(document.getElementById(HOST_ROOT.tool));
    if (!src) return Promise.reject(new Error('Upload bundle URL not found'));

    loadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module'; // an ES module: its PDF chunk loads beside it, only for a PDF (US-12 AC33)
      script.src = failures ? `${src}${src.includes('?') ? '&' : '?'}retry=${failures}` : src;
      script.onload = () => {
        const upload = window.HealthUpload;
        if (upload) {
          resolve(upload);
        } else {
          loadPromise = null;
          reject(new Error('Upload bundle loaded but HealthUpload not found'));
        }
      };
      script.onerror = () => {
        loadPromise = null;
        failures++;
        reject(new Error('Failed to load upload bundle'));
      };
      document.head.appendChild(script);
    });
    return loadPromise;
  };
}
