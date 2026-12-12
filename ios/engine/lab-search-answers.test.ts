import { expect, it } from 'vitest';
import { contractSchema, engineOptionalAnswersSwift } from './contract-swift';
import { answered } from './bundle.test-helpers';
import { capture } from './optional-answers.test-helpers';

it('US-25 AC60: a union reached through an array answer gets a decoder', () => {
  const schema = contractSchema();
  schema.doors.uploadViewJson.result = { type: 'array', items: schema.doors.uploadViewJson.result };
  expect(engineOptionalAnswersSwift(schema)).toContain('enum UploadViewSection: Codable');
});

it('US-25 AC60: lab search reads both kinds and an empty list', () => {
  const search = (query: string): unknown => answered('labSearchJson', query);
  const answers = { blank: search(''), core: search('Creatinine'), catalogue: search('Ferritin') };
  expect(answers).toMatchObject({ blank: [], core: expect.arrayContaining([expect.objectContaining({ kind: 'core' })]),
    catalogue: expect.arrayContaining([expect.objectContaining({ kind: 'catalogue' })]) });
  capture('labSearchJson', answers);
});
