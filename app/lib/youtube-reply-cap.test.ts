/**
 * US-27 AC7: the YouTube reply prompt says the 90-word cap holds for safety replies too, with the
 * emergency line counted inside it. Once, in the Reply rules, right under the length rule; never in the
 * web chat prompt, whose answers have no word cap. The wording is the owner's to approve.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string) => readFileSync(join(process.cwd(), 'app/lib', file), 'utf-8');
const SAFETY_CAP = 'Safety replies keep the cap.';

describe('the safety-reply cap line (US-27 AC7)', () => {
  const youtube = read('chat-youtube-prompt.md');

  it('is in the YouTube reply prompt once, in the Reply rules, after the length rule', () => {
    expect(youtube.split(SAFETY_CAP)).toHaveLength(2);
    const at = youtube.indexOf(SAFETY_CAP);
    const lengthRule = youtube.indexOf('**Length: three limits');
    expect(lengthRule).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(lengthRule);
    expect(at).toBeLessThan(youtube.indexOf('**Potassium Fiber Drink ownership:**'));
    const line = youtube.slice(at, youtube.indexOf('\n', at));
    expect(line).toContain('90 words');
    expect(line).toContain('emergency');
  });

  it('is not in the web chat prompt', () => {
    expect(read('chat-system-prompt.md')).not.toContain(SAFETY_CAP);
  });
});
