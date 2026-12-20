import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { UPLOAD_LABS_LABEL } from '../../packages/health-core/src/upload-text';

it('the iPhone upload title and buttons share the web label', () => {
  const sheet = readFileSync('ios/HealthRoadmap/LabUpload/LabUploadSheet.swift', 'utf8');
  expect(sheet.match(/^let uploadLabsLabel = "([^"]+)"/m)?.[1]).toBe(UPLOAD_LABS_LABEL);
});
