import { uploadReview } from '@roadmap/health-core/upload-review';
import { uploadSave } from '@roadmap/health-core/upload-save';

export const UPLOAD_ENGINE = { uploadReview, uploadSave, loadPdfReader: async () => {}, loadZipReader: async () => {} };
