import { writeFileSync } from 'node:fs';
import { encodePhoneWords, liveWords } from '../../packages/health-core/src/phone-words';

const file = new URL('../../packages/health-core/src/__fixtures__/phone-words.json', import.meta.url);
writeFileSync(file, encodePhoneWords(liveWords) + '\n');
