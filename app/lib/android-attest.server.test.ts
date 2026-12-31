import { expect, it, vi } from 'vitest';
import { X509Certificate } from 'node:crypto';
import { verifyAndroid, serialKey } from './android-attest.server';
import { der, fixture, root, rsa, signer, nonce, type Proof } from './android.test-helpers';
import { androidRoots } from './android-roots.server';

it.each([2, 3, 4, 100, 200, 300, 400])('US-84 hardware version %i', version => {
  const args = fixture({ version, extraTag: der(999, der(5)) });
  expect(verifyAndroid(args).keyId).toMatch(/^[a-f0-9]{64}$/);
});

it('accepts both invented anchors during rotation, including StrongBox', () => {
  const a = fixture({ att: 2, km: 2 }, [], rsa);
  const b = fixture();
  const roots = [...a.roots, ...b.roots];
  expect(verifyAndroid({ ...a, roots })).toEqual(verifyAndroid({ ...b, roots }));
  expect(androidRoots).toHaveLength(3);
  for (const pins of [[], androidRoots, b.roots]) expect(() => verifyAndroid({ ...a, roots: pins })).toThrow();
  expect(() => verifyAndroid({ ...b, chain: [...b.chain, a.chain[4]], roots })).toThrow();
});

const invalid: Record<string, Proof> = {
  unsorted: { extraTag: der(800, Buffer.from('3106020102020101', 'hex')) },
  old: { version: 1 }, hashAbsent: { hash: false }, hashEarly: { version: 2, hash: true },
  softwareAttestation: { att: 0 }, softwareKey: { km: 0 }, unknownLevel: { att: 3 },
  imported: { origin: 2 }, unknownOrigin: { origin: 3 }, purpose: { purpose: 3 },
  softwareBoot: { software: 704 }, softwareOrigin: { software: 702 }, softwarePurpose: { software: 1 },
  missingBoot: { missing: 704 }, missingOrigin: { missing: 702 }, missingPurpose: { missing: 1 },
  unlocked: { locked: 0 }, selfSigned: { state: 1 }, unverified: { state: 2 }, failed: { state: 3 },
  emptyKey: { boot: Buffer.alloc(0) }, zeroKey: { boot: Buffer.alloc(32) },
  wrongPackage: { package: 'com.drstanfield.healthroadmap.other' }, shared: { extra: true },
  debug: { digests: [Buffer.alloc(32, 9)] }, extraSigner: { digests: [signer, signer] },
  noSigner: { digests: [] }, sha1: { digests: [Buffer.alloc(20)] },
  absent: { noApp: true }, malformedApp: { app: der(48) },
  empty: { challenge: Buffer.alloc(0) }, short: { challenge: nonce.subarray(1) },
  altered: { challenge: Buffer.alloc(56) }, encoded: { challenge: Buffer.from(nonce.toString('base64url')) },
  indefinite: { malformed: b => Buffer.concat([Buffer.from([48,128]), b.subarray(3), Buffer.alloc(2)]) },
  trailing: { malformed: b => Buffer.concat([b, der(5)]) },
  nonminimal: { malformed: b => Buffer.concat([Buffer.from([48,130,0]), b.subarray(2)]) },
  duplicate: { extraTag: der(704, der(5)) }, truncated: { malformed: b => b.subarray(0,-1) },
  wideBoolean: { locked: Buffer.from([1, 1]) },
  badInteger: { extraTag: der(800, der(2, Buffer.from([0,1]))) },
  highTag: { extraTag: Buffer.from('bf8002020500', 'hex') },
};
it.each(Object.entries(invalid))('refuses %s', (_, proof) => {
  expect(() => verifyAndroid(fixture(proof))).toThrow();
});

const badCert: Record<string, Parameters<typeof fixture>[1]> = {
  intermediateOnly: [{ copies: 0 }, { copies: 1 }], rootOnly: [{ copies: 0 }, {}, {}, {}, { copies: 1 }],
  duplicateLeaf: [{ copies: 2 }], caLeaf: [{ ca: true }], nonCa: [{}, { ca: false }],
  nonCaRoot: [{}, {}, {}, {}, { ca: false }], noUsage: [{}, { omitUsage: true }],
  paddedUsage: [{ usage: 0xc0 }], wrongUsage: [{}, { usage: 128 }], rootUsage: [{}, {}, {}, {}, { usage: 128 }],
  path: [{}, {}, {}, {}, { path: 0 }], name: [{ issuer: 'wrong' }], signature: [{ signedBy: root }],
  expiredIssuer: [{}, { end: '260101000000Z' }],
  unknownCritical: [{ critical: true }], wrongCurve: [{ key: root }],
};
it.each(Object.entries(badCert))('rejects certificate %s', (_, certs) => {
  expect(() => verifyAndroid(fixture({}, certs))).toThrow();
});

it('US-84 accepts an earlier certificate of a pinned root key, past its own end date', () => {
  expect(verifyAndroid(fixture({}, [{}, {}, {}, {}, { end: '260101000000Z' }])).keyId).toMatch(/^[a-f0-9]{64}$/);
});

it('rejects future dates, noncanonical certificate bytes and every listed serial', () => {
  const a = fixture();
  expect(() => verifyAndroid({ ...a, now: 0 })).toThrow();
  for (const serial of ['00:AB', '00ac', 'AD']) {
    expect(() => verifyAndroid({ ...a, blocked: new Set([serialKey(serial)]) })).toThrow();
  }
  const trailing = Buffer.concat([Buffer.from(a.chain[0], 'base64'), Buffer.alloc(1)]).toString('base64');
  for (const bad of [trailing, a.chain[0] + ' ']) {
    expect(() => verifyAndroid({ ...a, chain: [bad, ...a.chain.slice(1)] })).toThrow();
  }
});

it('distinguishes an unpinned CA with identical subject and a different public key', () => {
  const pinned = fixture();
  const other = fixture({}, [], rsa);
  expect(() => verifyAndroid({ ...other, roots: pinned.roots })).toThrow();
  expect(() => verifyAndroid({ ...pinned, chain: [...pinned.chain, pinned.chain[4]] })).toThrow();
});

it('requires full nonce and signer lengths even when expected bytes match', () => {
  const short = Buffer.alloc(20);
  expect(() => verifyAndroid({ ...fixture({ digests: [short] }), signer: short })).toThrow();
  expect(() => verifyAndroid({ ...fixture({ challenge: short }), challenge: short })).toThrow();
});

it('requires a leaf description and refuses v1 even with a boot hash', () => {
  expect(() => verifyAndroid(fixture({}, [{ copies: 0 }]))).toThrow();
  expect(() => verifyAndroid(fixture({ version: 1, hash: true }))).toThrow();
});

it('checks boolean and high-tag minimality even inside future fields', () => {
  for (const extraTag of [der(900, Buffer.from('010101','hex')), Buffer.from('bf808704020500','hex')]) {
    expect(() => verifyAndroid(fixture({ extraTag }))).toThrow();
  }
});

const expired = { end: '260101000000Z' };
const factorySigner = { ...expired, ca: false, usage: 128 };
it.each([1, 127, 254])('US-84 accepts deviceLocked byte %i', locked => {
  expect(verifyAndroid(fixture({ locked })).keyId).toBeTruthy();
});

it('US-84 ignores factory dates but checks every serial', () => {
  expect(verifyAndroid(fixture({}, [{}, expired], rsa, 'factory')).keyId).toBeTruthy();
  const a = fixture({}, [expired, factorySigner, { start: '300101000000Z' }, expired], rsa, 'factory');
  expect(verifyAndroid(a).keyId).toBeTruthy();
  for (const serial of ['ab', 'ac', 'ad', 'ae']) {
    expect(() => verifyAndroid({ ...a, blocked: new Set([serial]) })).toThrow();
  }
});

it('US-84 rejects two valid descriptions even with a factory digitalSignature signer', () => {
  const a = fixture({}, [{}, { ...factorySigner, copies: 1 }], rsa, 'factory');
  expect(() => verifyAndroid(a)).toThrow();
});

it('US-84 confines the factory exception to the immediate signer and checks names and signatures', () => {
  for (const changes of [[{ issuer: '1 ' }, factorySigner], [{ signedBy: root }, factorySigner],
    [{}, { ...factorySigner, omitBasic: true }], [{}, { ...factorySigner, usage: 4 }], [{}, factorySigner, { ca: false, usage: 128 }]]) {
    expect(() => verifyAndroid(fixture({}, changes, rsa, 'factory'))).toThrow();
  }
});

it.each([root, rsa])('US-84 dates every remote intermediate independently of the root key', anchor => {
  for (const depth of [1, 2, 3]) {
    const certs = Array.from({ length: 4 }, (_, i) => i === depth
      ? { start: '261231000000Z', end: '270102000000Z' } : i ? {} : expired);
    const a = fixture({ att: 2, km: 2 }, certs, anchor);
    expect(verifyAndroid(a).keyId).toBeTruthy();
    for (const days of [-2, 2]) expect(() => verifyAndroid({ ...a, now: a.now + days * 86400000 })).toThrow();
  }
});

it('US-84 gives unknown subjects no factory exemptions', () => {
  for (const name of [{ remoteCN: 'Other' }, { remoteOrg: 'Other' }]) {
    expect(() => verifyAndroid(fixture({}, [{}, {}, {}, name]))).toThrow();
  }
  expect(verifyAndroid(fixture({}, [], rsa, 'unknown')).keyId).toBeTruthy();
  for (const signer of [expired, { ca: false, usage: 128 }]) {
    expect(() => verifyAndroid(fixture({}, [{}, signer], rsa, 'unknown'))).toThrow();
  }
});

it('US-84 checks algorithm agreement independently of signature verification', () => {
  const a = fixture({}, [{ mismatch: true }]);
  const verify = vi.spyOn(X509Certificate.prototype, 'verify').mockReturnValue(true);
  try { expect(() => verifyAndroid(a)).toThrow(); } finally { verify.mockRestore(); }
});

it('US-84 requires the platform to recognize remote issuers as CAs too', () => {
  const a = fixture();
  const ca = vi.spyOn(X509Certificate.prototype, 'ca', 'get').mockReturnValue(false);
  try { expect(() => verifyAndroid(a)).toThrow(); } finally { ca.mockRestore(); }
});
