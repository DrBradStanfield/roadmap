/**
 * US-63 AC6: the shared credential rules agent-channel.mjs and merge-batch.mjs refuse on. PATTERNS
 * (tools/secret-rules.mjs) and isSecretName (tools/secret-names.mjs), imported directly. Cases ported
 * from the retired tools/codex-review.test.ts (2026-11-30), with the fake values unchanged.
 */
import { describe, expect, it, vi } from 'vitest';
import { checkGitEnv, SplitRefusal } from './split-stories-guards.mjs';
import { checkoutEnv, PATTERNS } from './secret-rules.mjs';
import { isSecretName } from './secret-names.mjs';

// Every shape is assembled at run time, so this file never holds one.
const j = (...p: string[]) => p.join('');
const body = (n: number) => Array.from({ length: n }, (_, i) => 'aB3dE6gH9k'[i % 10]).join('');
const SHAPES: Record<string, string> = {
  shopify: j('shp', 'at_', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'),
  openai_anthropic: j('s', 'k-', 'proj-', body(40)),
  stripe: j('sk', '_live_', body(24)),
  aws_access_key: j('AK', 'IA', 'AB3DE6GH9KAB3DE6'),
  google_api_key: j('AI', 'za', body(35)),
  slack_token: j('xo', 'xb-', '1234567890-', body(24)),
  github_token: j('gh', 'p_', body(36)),
  github_pat: j('github', '_pat_', body(40)),
  google_oauth_secret: j('GOC', 'SPX-', body(28)),
  google_oauth_token: j('ya', '29.', body(40)),
  private_key: j('-----BEGIN ', 'PRIVATE KEY-----', '\n', body(64), '\n'),
  discord_webhook: j('https://discord', '.com/api/webhooks/', '123456789012345678/', body(30)),
  slack_webhook: j('https://hooks.', 'slack.com/services/', 'T0SYNTH01/B0SYNTH02/', body(24)),
  gitlab_token: j('gl', 'pat-', body(20)),
  meta_token: j('EA', 'A', body(60)),
};
/** The names of every PATTERNS shape found in the text. */
const hits = (text: string) => Object.entries(PATTERNS).filter(([, re]) => new RegExp(re).test(text)).map(([name]) => name);

describe('US-63 AC6: known credential shapes', () => {
  it('the table covers every shape in PATTERNS', () => {
    expect(Object.keys(SHAPES).sort()).toEqual(Object.keys(PATTERNS).sort());
  });

  it.each(Object.entries(SHAPES))('finds %s under any name', (name, text) => {
    expect(hits(`value: ${text}\n`)).toContain(name);
  });

  it('a token in URL userinfo, or after `:` or `@`, is found; so are `sk-ant-`-style keys with no digit and a digit far along', () => {
    const letters = (n: number) => 'abcdefghijKLMNOPQRST'.repeat(10).slice(0, n);
    const CASES: Record<string, [string, string]> = {
      'git-remote.txt': ['github_token', `https://${SHAPES.github_token}@github.com/org/repo.git`],
      'stripe-url.txt': ['stripe', `https://${SHAPES.stripe}:@api.stripe.com/v1/charges`],
      's3.txt': ['aws_access_key', `s3://${SHAPES.aws_access_key}:x@bucket/key`],
      'userinfo.txt': ['google_api_key', `https://user:${SHAPES.google_api_key}@host.example.test/`],
      'gitlab.txt': ['gitlab_token', `https://oauth2:${SHAPES.gitlab_token}@gitlab.example.test/g/p.git`],
      'at.txt': ['google_oauth_token', `bearer@${SHAPES.google_oauth_token}`],
      'colon.txt': ['meta_token', `token:${SHAPES.meta_token}`],
      'sk-ant.txt': ['openai_anthropic', j('s', 'k-', 'ant-', letters(30))],
      'sk-far-digit.txt': ['openai_anthropic', j('s', 'k-', letters(90), '7')],
    };
    for (const [file, [name, text]] of Object.entries(CASES)) expect([file, hits(`${text}\n`)]).toEqual([file, expect.arrayContaining([name])]);
  });

  it('a shape glued to the end of a word is not found (the NW and NB lookbehinds)', () => {
    const UNGUARDED = ['private_key', 'discord_webhook', 'slack_webhook']; // armour or a host name starts these
    for (const [name, text] of Object.entries(SHAPES)) {
      if (UNGUARDED.includes(name)) continue;
      expect([name, hits(`word${text}`)]).toEqual([name, expect.not.arrayContaining([name])]);
    }
  });

  it('a discord webhook id is 17 to 20 digits', () => {
    const id = /webhooks\/(\d+)\//.exec(SHAPES.discord_webhook)![1];
    const withId = (n: number) => SHAPES.discord_webhook.replace(id, (id + id).slice(0, n));
    expect([16, 17, 20, 21].map((n) => hits(withId(n)).includes('discord_webhook'))).toEqual([false, true, true, false]);
  });

  it('prose naming a prefix, PEM armour alone, a digit-free `sk-` word and a base64 run do not trip it', () => {
    const prose = [
      'Shopify admin tokens start with shpat_ and Stripe keys with sk_live_; Slack bot tokens start xoxb-, GitHub ones ghp_ or github_pat_.',
      'Google keys begin AIza, AWS ones AKIA, OAuth secrets GOCSPX- and tokens ya29., GitLab glpat-, Meta EAA.',
      'See sk-learn-compatible-models and the sk-ant-typed-by-the-user fixture.',
      'Webhooks look like discord.com/api/webhooks/ and hooks.slack.com/services/ followed by ids.',
      j('-----BEGIN ', 'PRIVATE KEY-----'), '-----END PRIVATE KEY-----',
      j('data:image/png;base64,iVBOR+', 'EA', 'A', body(60)),
      j('iVBOR/', 'AK', 'IA', 'AB3DE6GH9KAB3DE6', ' and x+', 'AI', 'za', body(35)), // the base64 guard stays for alphanumeric prefixes
    ].join('\n');
    expect(hits(prose)).toEqual([]);
  });
});

describe('US-63 AC6: credential file names', () => {
  const isSecretPath = (p: string) => p.split('/').some(isSecretName);
  it('names a credential file in any component, and not code named env', () => {
    expect(isSecretPath('claude-integration/.env')).toBe(true);
    expect(isSecretPath('config/prod.env.js')).toBe(true);
    expect(isSecretPath('src/env.ts')).toBe(false);
  });
  // `.env*` (.envrc, .env~), `*.env` (deploy/prod.env, a keys.env/ folder), `*.env.*` (secrets.env.bak),
  // `env.<stage>`, and any case (x/.ENV.Local). The lists are the retired suite's, unchanged.
  const CREDENTIAL = ['.env~', '.env-old', '.env_backup', '.envrc', 'env.local', 'secrets.env.bak', 'cfg/env.production', 'x/.ENV.Local', 'deploy/prod.env', 'keys.env/inner.txt', 'env.local.bak'];
  const ORDINARY = ['environment.ts', 'env.ts', 'env.d.ts', 'vite-env.d.ts', 'env.test.ts', 'envelope.txt', 'dotenv.js', 'src/env/config.ts', 'my.environment.md'];
  it.each(CREDENTIAL)('%s is a credential file', (p) => expect(isSecretPath(p)).toBe(true));
  it.each(ORDINARY)('%s is not', (p) => expect(isSecretPath(p)).toBe(false));
});

const checkoutVars = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE'];
it.each(checkoutVars)('filters %s for Git and refuses it for split-stories', (name) => {
  expect(checkoutEnv({ [name]: 'other', GIT_AUTHOR_NAME: 'test' })).toEqual({ GIT_AUTHOR_NAME: 'test' });
  try {
    for (const key of checkoutVars) vi.stubEnv(key, undefined);
    vi.stubEnv(name, 'other');
    expect(checkGitEnv).toThrow(SplitRefusal);
    expect(checkGitEnv).toThrow(`${name} is set; unset GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR and GIT_INDEX_FILE and run from the checkout`);
  } finally {
    vi.unstubAllEnvs();
  }
});
