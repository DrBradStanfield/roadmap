import { expect, it } from 'vitest';
import { answered } from './bundle.test-helpers';
import { capture } from './optional-answers.test-helpers';

it('US-25 AC60: the verdicts keep the order of files and ZIP members', () => {
  const pick: unknown = answered('uploadVerdictsJson', JSON.stringify({
    files: [{ name: 'one.pdf', bytes: 1 }, { name: 'two.pdf', bytes: 50000000 }, { name: 'three.xyz', bytes: 1 }],
    zipMembers: ['.hidden.pdf', 'folder/report.pdf'],
  }));
  expect(pick).toMatchObject({ files: ['keep', 'tooLarge', 'unsupported'], zipMembers: ['hidden', 'keep'] });
  capture('uploadVerdictsJson', { pick, empty: answered('uploadVerdictsJson', '{}') });
});
