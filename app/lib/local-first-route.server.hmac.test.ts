import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { getClientIp, verifyAppProxySignature } from './local-first-route.server';
import { forgedQuery, proxyPairs, proxySignature, signedQuery, TEST_PROXY_SECRET } from './app-proxy.test-helpers';

const SECRET = TEST_PROXY_SECRET;
const NOW = 1_780_000_000; // fixed "current" time, seconds

/** Build a request URL signed the way Shopify's app proxy signs it. */
function signedUrl(params: Record<string, string>, secret = SECRET): string {
  const message = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  const signature = crypto.createHmac('sha256', secret).update(message).digest('hex');
  const qs = new URLSearchParams({ ...params, signature });
  return `https://health-tool-app.fly.dev/api/lab-import-v2?${qs}`;
}

const baseParams = {
  shop: 'microvitamin.myshopify.com',
  path_prefix: '/apps/health-tool-1',
  timestamp: String(NOW),
};

let savedSecret: string | undefined;
beforeAll(() => {
  savedSecret = process.env.SHOPIFY_API_SECRET;
  process.env.SHOPIFY_API_SECRET = SECRET;
});
afterAll(() => {
  process.env.SHOPIFY_API_SECRET = savedSecret;
});

describe('verifyAppProxySignature', () => {
  it('accepts a correctly signed proxy request', () => {
    const req = new Request(signedUrl(baseParams));
    expect(verifyAppProxySignature(req, NOW)).toBe(true);
  });

  it('accepts extra app params (batchId) covered by the signature', () => {
    const req = new Request(signedUrl({ ...baseParams, batchId: 'batch_abc123' }));
    expect(verifyAppProxySignature(req, NOW)).toBe(true);
  });

  it('rejects a tampered param', () => {
    const url = signedUrl(baseParams).replace('health-tool-1', 'evil-prefix');
    expect(verifyAppProxySignature(new Request(url), NOW)).toBe(false);
  });

  it('rejects a signature minted with the wrong secret', () => {
    const req = new Request(signedUrl(baseParams, 'wrong-secret'));
    expect(verifyAppProxySignature(req, NOW)).toBe(false);
  });

  it('rejects a missing or malformed signature', () => {
    const qs = new URLSearchParams(baseParams);
    expect(verifyAppProxySignature(new Request(`https://x.test/api?${qs}`), NOW)).toBe(false);
    expect(verifyAppProxySignature(new Request(`https://x.test/api?${qs}&signature=nothex`), NOW)).toBe(false);
  });

  it('rejects a stale timestamp (replay outside the ±10-minute window)', () => {
    const req = new Request(signedUrl({ ...baseParams, timestamp: String(NOW - 11 * 60) }));
    expect(verifyAppProxySignature(req, NOW)).toBe(false);
  });

  // US-09 AC24: Shopify sends each of its own params once. A second copy is a
  // forgery even when the signature covers the comma-joined values.
  it.each(['logged_in_customer_id', 'path_prefix', 'shop', 'timestamp'])(
    'rejects a duplicated %s even when the signature covers both copies',
    (key) => {
      const pairs: [string, string][] = [...proxyPairs('111', NOW)];
      const value = pairs.find(([k]) => k === key)![1];
      pairs.push([key, value]);
      const req = new Request(`https://x.test/api${signedQuery(pairs)}`);
      expect(verifyAppProxySignature(req, NOW)).toBe(false);
    },
  );

  it('rejects a duplicated signature', () => {
    const qs = signedQuery(proxyPairs('111', NOW));
    const sig = new URLSearchParams(qs).get('signature');
    expect(verifyAppProxySignature(new Request(`https://x.test/api${qs}`), NOW)).toBe(true);
    expect(verifyAppProxySignature(new Request(`https://x.test/api${qs}&signature=${sig}`), NOW)).toBe(false);
  });

  it('rejects the prepended-customer forgery a last-copy verifier accepts', () => {
    expect(verifyAppProxySignature(new Request(`https://x.test/api${forgedQuery('999', '111', NOW)}`), NOW)).toBe(false);
    expect(verifyAppProxySignature(new Request(`https://x.test/api${forgedQuery('999', '', NOW)}`), NOW)).toBe(false);
  });

  it('still accepts a repeated app param (only Shopify params must be single)', () => {
    const pairs: [string, string][] = [...proxyPairs('111', NOW), ['tag', 'a'], ['tag', 'b']];
    expect(verifyAppProxySignature(new Request(`https://x.test/api${signedQuery(pairs)}`), NOW)).toBe(true);
  });

  it('rejects everything when the secret env is missing', () => {
    delete process.env.SHOPIFY_API_SECRET;
    const req = new Request(signedUrl(baseParams));
    expect(verifyAppProxySignature(req, NOW)).toBe(false);
    process.env.SHOPIFY_API_SECRET = SECRET;
  });
});


/**
 * US-09 AC24a (GHSA-7855-c9j7-29xq): Shopify's signed message has no separator
 * between pairs, so a query it signed can be re-split into different pairs
 * with the same message. Each case signs `signedPairs` (what Shopify saw) and
 * sends `sentPairs` under that signature.
 */
describe('verifyAppProxySignature: re-split signed queries (US-09 AC24a)', () => {
  const resplit = (signedPairs: [string, string][], sentPairs: [string, string][]) => {
    const qs = new URLSearchParams(sentPairs);
    qs.append('signature', proxySignature(signedPairs));
    return new Request(`https://health-tool-app.fly.dev/api/chat?${qs}`);
  };
  const [, ...shopifyTail] = proxyPairs('', NOW); // path_prefix, shop, timestamp

  it('refuses a guest query re-split around an "=" in an extra value', () => {
    const signed: [string, string][] = [['a', 'Xlogged_in_customer_id=123'], ['logged_in_customer_id', ''], ...shopifyTail];
    const [pathPrefix, ...rest] = shopifyTail;
    const sent: [string, string][] = [['a', 'X'], ['logged_in_customer_id', '123'], [`logged_in_customer_id=${pathPrefix[0]}`, pathPrefix[1]], ...rest];
    expect(verifyAppProxySignature(resplit(signed, sent), NOW)).toBe(false);
  });

  it('refuses a guest query re-split with no "=" in any key or value', () => {
    const signed: [string, string][] = [['a', 'Vb'], ['logged_in_customer_id', ''], ['logged_in_customer_idlogged_in_customer_id', '123'], ...shopifyTail];
    const sent: [string, string][] = [['a', 'V'], ['blogged_in_customer_id', 'logged_in_customer_id'], ['logged_in_customer_id', '123'], ...shopifyTail];
    expect(sent.flat().some((x) => x.includes('='))).toBe(false);
    expect(verifyAppProxySignature(resplit(signed, sent), NOW)).toBe(false);
  });

  it('refuses an old signed query re-split so its timestamp reads as fresh (AC24b)', () => {
    const OLD = NOW - 3600;
    const [pathPrefix, shop] = shopifyTail;
    const signed: [string, string][] = [['logged_in_customer_id', ''], pathPrefix, shop, ['t', `Xtimestamp=0${NOW}`], ['timestamp', String(OLD)], ['u', 'Z']];
    const sent: [string, string][] = [['logged_in_customer_id', ''], pathPrefix, shop, ['t', 'X'], ['timestamp', `0${NOW}`], [`timestamp=${OLD}u`, 'Z']];
    expect(verifyAppProxySignature(resplit(signed, sent), NOW)).toBe(false);
  });

  it('refuses the same re-split with a plain future timestamp, which only the key-once rule catches (AC24b, adversary R1)', () => {
    const OLD = NOW - 3600;
    const [pathPrefix, shop] = shopifyTail;
    const signed: [string, string][] = [['logged_in_customer_id', ''], pathPrefix, shop, ['t', `Xtimestamp=${NOW}`], ['timestamp', String(OLD)], ['u', 'Z']];
    const sent: [string, string][] = [['logged_in_customer_id', ''], pathPrefix, shop, ['t', 'X'], ['timestamp', String(NOW)], [`timestamp=${OLD}u`, 'Z']];
    expect(verifyAppProxySignature(resplit(signed, sent), NOW)).toBe(false);
  });

  it('refuses a message that spells shop= or path_prefix= twice (AC24b generalized)', () => {
    for (const key of ['shop', 'path_prefix']) {
      const pairs: [string, string][] = [['a', `x${key}=y`], ...proxyPairs('', NOW)];
      expect(verifyAppProxySignature(resplit(pairs, pairs), NOW)).toBe(false);
    }
  });

  it('refuses a timestamp that is not plain digits (AC24b)', () => {
    for (const ts of [`0${NOW}`, `${NOW}.0`, ` ${NOW}`, `${NOW}e0`]) {
      const pairs: [string, string][] = [['logged_in_customer_id', ''], ...shopifyTail.slice(0, 2), ['timestamp', ts]];
      expect(verifyAppProxySignature(resplit(pairs, pairs), NOW)).toBe(false);
    }
  });

  it('control: both queries as Shopify signed them still pass', () => {
    const guest: [string, string][] = [['a', 'Vb'], ['logged_in_customer_id', ''], ...shopifyTail];
    expect(verifyAppProxySignature(resplit(guest, guest), NOW)).toBe(true);
    const customer: [string, string][] = [['conversationId', 'c-1'], ['localFirst', '1'], ...proxyPairs('555', NOW), ['sessionToken', 't-1']];
    expect(verifyAppProxySignature(resplit(customer, customer), NOW)).toBe(true);
  });
});

describe('getClientIp (US-32 M-6)', () => {
  const ip = (headers: Record<string, string>, trust: 'fly' | 'shopify') =>
    getClientIp(new Request('https://x.test/', { headers }), trust);

  describe("trust: 'fly' — the caller reaches Fly directly (mcp, google-token, reminders-v2)", () => {
    it('uses the header Fly writes and ignores the one a client can forge', () => {
      expect(ip({ 'fly-client-ip': '203.0.113.7', 'x-forwarded-for': '6.6.6.6, 203.0.113.7' }, 'fly')).toBe('203.0.113.7');
    });

    it('never falls back to a forgeable X-Forwarded-For', () => {
      expect(ip({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }, 'fly')).toBe('unknown');
      expect(ip({}, 'fly')).toBe('unknown');
    });
  });

  describe("trust: 'shopify' — browser -> Shopify app proxy -> Fly", () => {
    // Fly's peer is Shopify's egress, so Fly-Client-IP is Shopify, not the
    // shopper. The shopper is the hop Shopify added, one to the LEFT of the
    // entry Fly saw. Everything left of that is caller-supplied.
    it('takes the hop before the one Fly saw, not the leading (forgeable) entry', () => {
      expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9, 35.1.2.3', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('203.0.113.9');
    });

    it('a rotating forged first entry does not change the answer', () => {
      for (const forged of ['1.1.1.1', '2.2.2.2', '3.3.3.3, 4.4.4.4']) {
        expect(ip({ 'x-forwarded-for': `${forged}, 203.0.113.9, 35.1.2.3`, 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('203.0.113.9');
      }
    });

    it('handles Fly appending its own app IP after the peer', () => {
      // Documented shape: "the last address (rightmost) ... will be a shared or
      // dedicated IP address assigned to your app". Anchoring on Fly-Client-IP
      // (searched from the right) works whether or not that entry is last.
      expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9, 35.1.2.3, 66.0.0.1', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('203.0.113.9');
      expect(ip({ 'x-forwarded-for': '203.0.113.9, 35.1.2.3, 66.241.124.56', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('203.0.113.9');
    });

    it('a different shopper behind the same Shopify egress is a different IP', () => {
      expect(ip({ 'x-forwarded-for': '198.51.100.77, 35.1.2.3', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('198.51.100.77');
    });

    it('local dev: no Fly header and a single XFF entry is the caller', () => {
      expect(ip({ 'x-forwarded-for': '198.51.100.4' }, 'shopify')).toBe('198.51.100.4');
    });

    it('falls back to the Fly header when the Fly hop is not in XFF (US-52 AC4j)', () => {
      // No hop a trusted proxy wrote can be told apart: one shared key.
      expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
      expect(ip({ 'x-forwarded-for': '203.0.113.9', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
      expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9, 66.241.124.56', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
    });

    it('reads the Fly hop only where Fly writes it: last, or second to last (US-52 AC4j)', () => {
      const f = '35.1.2.3';
      // The Fly hop earlier in the list is not an anchor, wherever it sits.
      for (const xff of [
        `6.6.6.6, ${f}, 203.0.113.9, 66.241.124.56`,
        `6.6.6.6, ${f}, 7.7.7.7, 203.0.113.9, 66.241.124.56`,
        `${f}, 203.0.113.9, 66.241.124.56`,
        `6.6.6.6, ${f}, 7.7.7.7, 203.0.113.9`,
      ]) {
        const got = ip({ 'x-forwarded-for': xff, 'fly-client-ip': f }, 'shopify');
        expect(got, xff).toBe(f);
        expect(['6.6.6.6', '7.7.7.7'], xff).not.toContain(got);
      }
      // The legitimate shapes still give the shopper, whatever leads the list.
      expect(ip({ 'x-forwarded-for': `6.6.6.6, ${f}, 203.0.113.9, ${f}, 66.241.124.56`, 'fly-client-ip': f }, 'shopify')).toBe('203.0.113.9');
      expect(ip({ 'x-forwarded-for': `6.6.6.6, ${f}, 203.0.113.9, ${f}`, 'fly-client-ip': f }, 'shopify')).toBe('203.0.113.9');
      expect(ip({ 'x-forwarded-for': `2001:db8:1:2::9, ${f}, 66.241.124.56`, 'fly-client-ip': f }, 'shopify')).toBe('2001:db8:1:2::9');
    });

    it('falls back to the Fly header when nothing sits before the Fly hop (US-52 AC4j)', () => {
      expect(ip({ 'x-forwarded-for': '35.1.2.3, 66.241.124.56', 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
    });

    it('falls back to the Fly header when XFF is missing, unparseable, or holds only the Fly hop', () => {
      expect(ip({ 'fly-client-ip': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
      expect(ip({ 'fly-client-ip': '35.1.2.3', 'x-forwarded-for': ' , ,' }, 'shopify')).toBe('35.1.2.3');
      expect(ip({ 'fly-client-ip': '35.1.2.3', 'x-forwarded-for': '35.1.2.3' }, 'shopify')).toBe('35.1.2.3');
    });

    it('multi-hop XFF with no Fly header refuses to guess', () => {
      expect(ip({ 'x-forwarded-for': '6.6.6.6, 198.51.100.4' }, 'shopify')).toBe('unknown');
      expect(ip({}, 'shopify')).toBe('unknown');
    });
  });

  // US-52 AC4j as one table: the hop before Fly's entry counts only where Fly
  // writes that entry (second to last, or last); any other shape uses
  // Fly-Client-IP. F is Fly's peer (Shopify's egress), S the shopper, A the
  // app address Fly appends, and 6.6.6.6 / 7.7.7.7 hops a caller typed.
  const F = '35.1.2.3';
  const S = '203.0.113.9';
  const A = '66.241.124.56';
  const F6 = '2600:1f18:aa::1';
  const S6 = '2001:db8:1:2::9';
  const A6 = '2a09:8280:1::56';
  it.each<[string, string | undefined, string | undefined, 'fly' | 'shopify', string]>([
    ['Fly entry second to last: the hop before it', `${S}, ${F}, ${A}`, F, 'shopify', S],
    ['Fly entry last: the hop before it', `${S}, ${F}`, F, 'shopify', S],
    ['Fly entry earlier: fallback', `${S}, ${F}, 7.7.7.7, ${A}`, F, 'shopify', F],
    ['Fly entry first of four: fallback', `${F}, 6.6.6.6, 7.7.7.7, ${A}`, F, 'shopify', F],
    ['no Fly entry, several hops: fallback', `6.6.6.6, ${S}, ${A}`, F, 'shopify', F],
    ['no Fly entry, one hop: fallback', S, F, 'shopify', F],
    ['Fly entry repeated, the copy second to last counts', `6.6.6.6, ${F}, ${S}, ${F}, ${A}`, F, 'shopify', S],
    ['Fly entry repeated, the copy last counts', `6.6.6.6, ${F}, ${S}, ${F}`, F, 'shopify', S],
    ['Fly entry repeated at the end: the hop before the second-to-last copy', `${S}, ${F}, ${F}`, F, 'shopify', S],
    ['spoofed leading hop is ignored', `6.6.6.6, ${S}, ${F}, ${A}`, F, 'shopify', S],
    ['spoofed copy of the Fly entry early, real one second to last', `${F}, 6.6.6.6, ${S}, ${F}, ${A}`, F, 'shopify', S],
    ['nothing before the Fly entry: fallback', `${F}, ${A}`, F, 'shopify', F],
    ['empty header: fallback', '', F, 'shopify', F],
    ['blank hops only: fallback', ' , ,', F, 'shopify', F],
    ['missing header: fallback', undefined, F, 'shopify', F],
    ['IPv6 throughout, Fly entry second to last', `${S6}, ${F6}, ${A6}`, F6, 'shopify', S6],
    ['IPv6 Fly entry earlier: fallback', `${S6}, ${F6}, 7.7.7.7, ${A6}`, F6, 'shopify', F6],
    ['IPv6 shopper, IPv4 Fly entry last', `6.6.6.6, ${S6}, ${F}`, F, 'shopify', S6],
    ['spacing: no spaces after commas', `6.6.6.6,${S},${F},${A}`, F, 'shopify', S],
    ['spacing: padded hops and padded Fly header', `  6.6.6.6 ,  ${S}  ,${F} ,  ${A}  `, `  ${F} `, 'shopify', S],
    ['Fly entry twice and nothing else: fallback', `${F}, ${F}`, F, 'shopify', F],
    ['Fly header holding a list: no hop matches it, the header is returned as is', `${S}, ${F}, ${A}`, `${F}, 10.0.0.1`, 'shopify', `${F}, 10.0.0.1`],
    ['IPv6 hop in upper case, Fly header in lower case: fallback', `${S6}, ${F6.toUpperCase()}, ${A6}`, F6, 'shopify', F6],
    ['IPv4-mapped IPv6 hop, plain IPv4 Fly header: fallback', `${S}, ::ffff:${F}, ${A}`, F, 'shopify', F],
    ["Fly's value second to last: the hop before it", `198.51.100.4, ${F}, ${S}`, F, 'shopify', '198.51.100.4'],
    ["Fly's value second to last and last: the hop before the first", `198.51.100.4, ${F}, ${F}`, F, 'shopify', '198.51.100.4'],
    ["'fly' caller: Fly-Client-IP whatever the list holds", `${S}, ${F}, ${A}`, F, 'fly', F],
    ["'fly' caller: Fly entry earlier, still Fly-Client-IP", `${S}, ${F}, 7.7.7.7, ${A}`, F, 'fly', F],
    ["'fly' caller: no Fly header never reads the list, even one hop", S, undefined, 'fly', 'unknown'],
  ])('US-52 AC4j: %s', (_name, xff, fly, trust, expected) => {
    const headers: Record<string, string> = {};
    if (xff !== undefined) headers['x-forwarded-for'] = xff;
    if (fly !== undefined) headers['fly-client-ip'] = fly;
    expect(ip(headers, trust)).toBe(expected);
  });
});
