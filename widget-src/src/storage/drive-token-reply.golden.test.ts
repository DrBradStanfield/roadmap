// The Drive code exchange's reply check, pinned before its schema moved from zod's classic build to
// its mini build (packages/health-core/src/zod-golden.test.ts holds the shared schemas): the same
// replies are used or refused, with the same words. Rewrite only for a deliberate change:
// ZOD_GOLDEN_WRITE=1 npx vitest run <this file>.
import { describe, it } from 'vitest';
import { callResultAsync, checkGolden } from '../../../packages/health-core/src/zod-golden.test-helpers';
import { codeGrantReply } from './drive-token-reply';

const reply = (body: unknown) => new Response(JSON.stringify(body) ?? 'not json', { status: 200 });

describe('zod build change: the Drive code reply is read as before (golden from the classic build)', () => {
  it('every reply is used or refused exactly as the golden holds', async () => {
    await checkGolden(new URL('./drive-token-reply.golden.json', import.meta.url).pathname, {
      codeGrantReply: {
        seeds: () => [{ accessToken: 'test-access', refreshToken: 'test-refresh', expiresIn: 3599, idToken: 'test-id' }, { accessToken: 'test-access', expiresIn: 3599 }],
        run: (body) => callResultAsync(() => codeGrantReply(reply(body))),
      },
    }, process.env.ZOD_GOLDEN_WRITE === '1');
  });
});
