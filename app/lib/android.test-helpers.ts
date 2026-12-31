import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { keyHash } from './android-attest.server';

const bytes = (...n: number[]) => Buffer.from(n);
const hex = (s: string) => Buffer.from(s, 'hex');
export function der(tag: number, ...parts: Buffer[]) {
  const body = Buffer.concat(parts);
  const n = body.length;
  const id = tag < 256 ? bytes(tag) : bytes(191, 128 + (tag >> 7), tag & 127);
  return Buffer.concat([id, n < 128 ? bytes(n) : n < 256 ? bytes(129, n) : bytes(130, n >> 8, n), body]);
}
const seq = (...p: Buffer[]) => der(48, ...p);
const set = (...p: Buffer[]) => der(49, ...p);
const oct = (p: Buffer) => der(4, p);
const int = (n: number) => der(2, n < 128 ? bytes(n) : bytes(n >> 8, n));
const level = (n: number) => der(10, bytes(n));
const yes = hex('0101ff');
export const signer = Buffer.alloc(32, 7);
export const nonce = Buffer.alloc(56, 8);
export interface Proof {
  version?: number; att?: number; km?: number; challenge?: Buffer; package?: string; extra?: boolean;
  digests?: Buffer[]; app?: Buffer; noApp?: boolean; boot?: Buffer; locked?: number | Buffer; state?: number;
  origin?: number; purpose?: number; software?: number; missing?: number; extraTag?: Buffer; hash?: boolean;
  malformed?: (bytes: Buffer) => Buffer;
}

export function description(o: Proof = {}) {
  const version = o.version ?? 3;
  const pkg = seq(oct(Buffer.from(o.package ?? 'com.drstanfield.healthroadmap')), int(1));
  const app = seq(set(pkg, ...o.extra ? [pkg] : []), set(...(o.digests ?? [signer]).map(oct)));
  const fields = [
    [1, der(161, set(int(o.purpose ?? 2)))],
    [702, der(702, int(o.origin ?? 0))],
    [704, der(704, seq(oct(o.boot ?? bytes(1)), der(1, Buffer.isBuffer(o.locked) ? o.locked : bytes(o.locked ?? 255)),
      level(o.state ?? 0), ...(o.hash ?? version > 2) ? [oct(bytes(3))] : []))],
  ] as const;
  const software = fields.filter(([id]) => id === o.software).map(([, value]) => value);
  const hardware = fields.filter(([id]) => id !== o.software && id !== o.missing).map(([, value]) => value);
  const value = seq(int(version), level(o.att ?? 1), int(version === 2 ? 3 : version < 100 ? 4 : version),
    level(o.km ?? 1), oct(o.challenge ?? nonce), oct(bytes()),
    seq(...software, o.noApp ? bytes() : der(709, oct(o.app ?? app))), seq(...hardware, o.extraTag ?? bytes()));
  return o.malformed?.(value) ?? value;
}

const ec = (namedCurve = 'P-256') => generateKeyPairSync('ec', { namedCurve });
export const leaf = ec();
const middle = ec();
export const root = ec('P-384');
export const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
type Pair = { privateKey: KeyObject; publicKey: KeyObject };
const attribute = (oid: number, value: string) => set(seq(der(6, bytes(85, 4, oid)), der(19, Buffer.from(value))));
const upper = ec(), server = ec();
interface Cert {
  ca?: boolean; usage?: number; omitUsage?: boolean; start?: string; end?: string; issuer?: string;
  critical?: boolean; mismatch?: boolean; remoteCN?: string; remoteOrg?: string; omitBasic?: boolean;
  key?: Pair; signedBy?: Pair; copies?: number; path?: number;
}
export function fixture(o: Proof = {}, overrides: Cert[] = [], anchor: Pair = root, kind: 'remote' | 'factory' | 'unknown' = 'remote') {
  const keys = kind === 'remote' ? [leaf, middle, server, upper, anchor] : [leaf, middle, upper, anchor];
  const last = keys.length - 1;
  const names = keys.map((_, i) => {
    if (i === last - 1 && kind === 'remote') {
      return seq(attribute(3, overrides[i]?.remoteCN ?? 'Droid CA2'), attribute(10, overrides[i]?.remoteOrg ?? 'Google LLC'));
    }
    if (i === last - 1 && kind === 'factory') return seq(attribute(5, '12345'));
    return seq(attribute(3, String(i)));
  });
  const desc = seq(hex('060a2b06010401d679020111'), oct(description(o)));
  const raw = keys.map((key, i) => {
    const c = overrides[i] ?? {};
    const issuer = c.signedBy ?? keys[Math.min(i + 1, last)];
    const alg = issuer.publicKey.asymmetricKeyType === 'rsa' ? hex('300d06092a864886f70d01010b0500') : hex('300a06082a8648ce3d040302');
    const constraints = seq(hex('0603551d13'), yes, oct(seq((c.ca ?? i > 0) ? yes : bytes(), c.path == null ? bytes() : int(c.path))));
    const usage = c.usage ?? (i ? 4 : 128);
    const ku = seq(hex('0603551d0f'), yes, oct(der(3, bytes(usage === 4 ? 2 : usage === 128 ? 7 : 0, usage))));
    const unknown = c.critical ? seq(hex('0603551d42'), yes, oct(der(5))) : bytes();
    const exts = seq(c.omitBasic ? bytes() : constraints, unknown, c.omitUsage ? bytes() : ku,
      ...Array(c.copies ?? (i ? 0 : 1)).fill(desc));
    const date = (s: string) => der(23, Buffer.from(s));
    const tbs = seq(der(160, int(2)), int(171 + i), c.mismatch ? hex('300a06082a8648ce3d040303') : alg,
      c.issuer ? seq(attribute(3, c.issuer)) : names[Math.min(i + 1, last)],
      seq(date(c.start ?? '200101000000Z'), date(c.end ?? '400101000000Z')), names[i],
      (c.key ?? key).publicKey.export({ type: 'spki', format: 'der' }), der(163, exts));
    return seq(tbs, alg, der(3, bytes(0), sign('sha256', tbs, issuer.privateKey)));
  });
  const pin = keyHash((overrides[last]?.key ?? anchor).publicKey);
  return { chain: raw.map(x => x.toString('base64')), roots: [pin], signer, challenge: nonce,
    blocked: new Set<string>(), now: Date.UTC(2027, 0, 1) };
}
