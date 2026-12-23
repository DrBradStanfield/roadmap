import { readCode } from '../../tests/source-code.mjs';
import { expect, it } from 'vitest';
import { UPLOAD_LABS_LABEL } from '../../packages/health-core/src/upload-text';

it('the iPhone upload title and buttons share the web label', () => {
  const sheet = readCode('ios/HealthRoadmap/LabUpload/LabUploadSheet.swift');
  expect(sheet.match(/^let uploadLabsLabel = "([^"]+)"/m)?.[1]).toBe(UPLOAD_LABS_LABEL);
});
