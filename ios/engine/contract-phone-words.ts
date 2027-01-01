import { liveWords } from '../../packages/health-core/src/phone-words';
import * as z from '../../packages/health-core/src/zod';

function group(name: string, words: Readonly<Record<string, string>>) {
  const fields = Object.keys(words).map(key => [key, z.optional(z.string())]);
  const id = 'PhoneWords' + name.slice(0, 1).toUpperCase() + name.slice(1);
  return z.optional(z.object(Object.fromEntries(fields)).check(z.meta({ id })));
}

const groups = Object.entries(liveWords).map(([name, words]) => [name, group(name, words)]);
export const PHONE_WORDS_ANSWER = z.object(Object.fromEntries(groups)).check(z.meta({ id: 'PhoneWords' }));
