/**
 * US-63 AC6: the shared credential rules agent-channel.mjs and merge-batch.mjs refuse on. PATTERNS
 * (tools/secret-rules.mjs) and isSecretName (tools/secret-names.mjs), imported directly. Cases ported
 * from the retired tools/codex-review.test.ts (2026-11-30), with the fake values unchanged.
 */
import { describe, expect, it } from 'vitest';
import { PATTERNS } from './secret-rules.mjs';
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
