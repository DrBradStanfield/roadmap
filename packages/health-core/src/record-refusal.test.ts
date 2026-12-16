import { expect, it } from 'vitest';
import { StorageError } from './adapter';
import { RecordShapeError, SchemaTooNewError } from './migrate';
import { isRecordRefusal } from './sync-manager';

it.each([
  ['newer schema', new SchemaTooNewError(2, 1), true],
  ['record shape', new RecordShapeError('missing rows'), true],
  ['invalid JSON', new StorageError('read', undefined, new SyntaxError(), undefined, undefined, 'no-answer'), true],
  ['network', new StorageError('offline', undefined, new TypeError(), undefined, undefined, 'no-answer'), false],
  ['permission', new StorageError('denied', undefined, undefined, 403, undefined, 'refused'), false],
  ['unwrapped syntax error', new SyntaxError(), false],
  ['unrelated exception', new Error(), false],
])('classifies a record read with %s', (_name, error, refused) => {
  expect(isRecordRefusal(error)).toBe(refused);
});
