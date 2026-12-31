import { createHash, timingSafeEqual, X509Certificate, type KeyObject } from 'node:crypto';

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw new Error('attestation');
}

interface Item { tag: number; value: Buffer; children: Item[] }

// Universal tags retain the constructed bit. Explicit context tags use negative numbers (-1 for [0]).
function parse(bytes: Buffer, depth = 0, ordered = false, nonDer?: Item[]): Item[] {
  requireProof(depth < 16);
  let i = 0;
  let previous = 0;
  const items: Item[] = [];
  const byte = () => bytes.readUInt8(i++);
  while (i < bytes.length) {
    const start = i;
    const first = byte();
    let tag = first;
    if ((first & 0xe0) === 0xa0) {
      let n = first & 31;
      if (n === 31) {
        n = 0;
        let b;
        do {
          b = byte();
          requireProof(n < 0x1000000 && (n || b !== 128));
          n = n * 128 + (b & 127);
        } while (b & 128);
        requireProof(n >= 31);
      }
      tag = -1 - n;
    } else requireProof([1, 2, 3, 4, 5, 6, 10, 12, 18, 19, 20, 22, 23, 24, 28, 30, 48, 49].includes(tag));
    let size = byte();
    if (size >= 128) {
      const count = size - 128;
      requireProof(count >= 1 && count <= 3 && bytes[i] !== 0);
      size = bytes.readUIntBE(i, count);
      i += count;
      requireProof(size >= 128);
    }
    requireProof(i + size <= bytes.length);
    const value = bytes.subarray(i, i + size);
    i += size;
    if (tag === 1) requireProof(size === 1);
    if (tag === 2 || tag === 10) {
      requireProof(size && !(value[0] & 128) && (size === 1 || value[0] || value[1] & 128));
    }
    if (tag === 3) {
      const pad = value[0];
      requireProof(pad <= 7 && (size > 1 || !pad) && !(value[size - 1] & ((1 << pad) - 1)));
    }
    if (tag === 5) requireProof(!size);
    if (tag === 6) requireProof(size && !(value[size - 1] & 128) &&
      !value.some((b, j) => b === 128 && (!j || !(value[j - 1] & 128))));
    const children = first & 32 ? parse(value, depth + 1, tag === 49, nonDer) : [];
    if (tag < 0) requireProof(children.length === 1);
    if (ordered && start) requireProof(bytes.subarray(previous, start).compare(bytes.subarray(start, i)) <= 0);
    previous = start;
    const item = { tag, value, children };
    if (tag === 1 && value[0] !== 0 && value[0] !== 255) {
      requireProof(nonDer);
      nonDer.push(item);
    }
    items.push(item);
    if (depth === 0) requireProof(start === 0);
  }
  return items;
}

function field(item: Item, tag: number) {
  requireProof(item?.tag === tag);
  return item.value;
}

function sequence(item: Item, count?: number) {
  field(item, 48);
  if (count !== undefined) requireProof(item.children.length === count);
  return item.children;
}

function set(item: Item) {
  field(item, 49);
  return item.children;
}

function number(item: Item, tag = 2) {
  const value = field(item, tag);
  return value.readUIntBE(0, value.length);
}

function authorization(item: Item, wanted: number) {
  const fields = sequence(item);
  requireProof(fields.every((x, i) => x.tag < 0 && (!i || x.tag < fields[i - 1].tag)));
  const found = fields.find(x => x.tag === -1 - wanted);
  requireProof(found);
  return found.children[0];
}

function checkApp(software: Item, signer: Buffer) {
  const [packages, digests] = sequence(parse(field(authorization(software, 709), 4))[0], 2);
  requireProof(set(packages).length === 1 && set(digests).length === 1);
  const [name, version] = sequence(packages.children[0], 2);
  field(version, 2);
  requireProof(field(name, 4).equals(Buffer.from('com.drstanfield.healthroadmap')));
  const digest = field(digests.children[0], 4);
  requireProof(digest.length === 32 && digest.equals(signer));
}

function checkDescription(bytes: Buffer, challenge: Buffer, signer: Buffer) {
  const nonDer: Item[] = [];
  const [v, level, km, kmLevel, nonce, id, software, hardware] = sequence(parse(bytes, 0, false, nonDer)[0], 8);
  const version = number(v);
  requireProof(version >= 2);
  number(km);
  field(id, 4);
  requireProof([1, 2].includes(number(level, 10)) && [1, 2].includes(number(kmLevel, 10)));
  requireProof(challenge.length === 56 && timingSafeEqual(field(nonce, 4), challenge));
  checkApp(software, signer);
  requireProof(number(authorization(hardware, 702)) === 0);
  const purposes = set(authorization(hardware, 1)).map(x => number(x));
  requireProof(purposes.includes(2) && purposes.every((n, i) => !i || n > purposes[i - 1]));
  const [key, locked, state, hash] = sequence(authorization(hardware, 704), version === 2 ? 3 : 4);
  requireProof(nonDer.every(item => item === locked));
  requireProof(field(key, 4).some(Boolean) && field(locked, 1)[0] !== 0 && number(state, 10) === 0);
  if (version > 2) field(hash, 4);
}

const DESCRIPTION = '2b06010401d679020111';

function extensions(raw: Buffer, depth: number, factorySigner: boolean) {
  const [tbs, algorithm] = sequence(parse(raw)[0], 3);
  const parts = sequence(tbs, 8);
  requireProof(parts[0].tag === -1 && number(parts[0].children[0]) === 2);
  requireProof(field(parts[2], 48).equals(field(algorithm, 48)));
  const wrapper = parts[7];
  requireProof(wrapper.tag === -4);
  const values = new Map<string, Buffer>();
  for (const ext of sequence(wrapper.children[0])) {
    const fields = sequence(ext);
    const oid = field(fields[0], 6).toString('hex');
    requireProof(!values.has(oid) && values.size < 64);
    if (fields.length === 3) {
      requireProof(field(fields[1], 1)[0] === 255 && ['551d13', '551d0f', DESCRIPTION].includes(oid));
    } else requireProof(fields.length === 2);
    values.set(oid, field(fields[fields.length - 1], 4));
  }
  const usage = values.get('551d0f');
  if (depth || usage) {
    requireProof(usage);
    const bits = field(parse(usage)[0], 3);
    requireProof(bits[1] & (depth && !factorySigner ? 4 : 128));
    requireProof(bits[bits.length - 1] & (1 << bits[0]));
  }
  const basic = values.get('551d13');
  if (depth) requireProof(basic);
  if (depth) requireProof(!values.has(DESCRIPTION));
  if (basic && (!depth || factorySigner)) sequence(parse(basic)[0], 0);
  else if (basic) {
    const constraints = sequence(parse(basic)[0]);
    requireProof(field(constraints[0], 1)[0] === 255 && constraints.length <= 2);
    if (constraints.length === 2) requireProof(number(constraints[1]) >= depth - 1);
  }
  return { desc: values.get(DESCRIPTION), issuerName: field(parts[3], 48), subject: field(parts[5], 48) };
}

export const serialKey = (hex: string) => hex.replaceAll(':', '').toLowerCase().replace(/^0+(?=.)/, '');

export const keyHash = (key: KeyObject) => createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');

export function verifyAndroid(opts: {
  chain: string[]; roots: readonly string[]; blocked: ReadonlySet<string>;
  challenge: Buffer; signer: Buffer; now: number;
}) {
  requireProof(opts.chain.length >= 2 && opts.chain.length <= 8);
  const chain = opts.chain.map(encoded => {
    const raw = Buffer.from(encoded, 'base64');
    const cert = new X509Certificate(raw);
    requireProof(raw.toString('base64') === encoded && raw.equals(cert.raw));
    return cert;
  });
  requireProof(opts.roots.includes(keyHash(chain[chain.length - 1].publicKey)));
  // KeyAttestationCertPath.provisioningMethod uses the subject immediately below the root.
  const names = chain[chain.length - 2].subject.split('\n');
  const factory = names.some(name => name.startsWith('serialNumber='));
  const remote = names.includes('CN=Droid CA2') && names.includes('O=Google LLC');
  requireProof(factory || remote || chain.length === 3 || chain.length === 4);
  let signerSubject: Buffer | undefined;
  for (let i = chain.length - 1; i >= 0; i--) {
    const cert = chain[i];
    const issuer = chain[i + 1] ?? cert;
    requireProof(!chain.slice(i + 1).some(parent => parent.raw.equals(cert.raw)));
    const factorySigner = factory && i === 1 && issuer !== cert && !cert.ca;
    const { desc, issuerName, subject } = extensions(cert.raw, i, factorySigner);
    requireProof(cert.ca === (i > 0 && !factorySigner));
    requireProof(signerSubject ? issuerName.equals(signerSubject) : cert.checkIssued(issuer));
    if (factorySigner) signerSubject = subject;
    requireProof(cert.verify(issuer.publicKey));
    if (i && issuer !== cert && !factory) {
      requireProof(Date.parse(cert.validFrom) <= opts.now && opts.now <= Date.parse(cert.validTo));
    }
    requireProof(!opts.blocked.has(serialKey(cert.serialNumber)));
    if (!i) {
      requireProof(desc);
      checkDescription(desc, opts.challenge, opts.signer);
    }
  }
  const key = chain[0].publicKey;
  requireProof(key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1');
  return { keyId: keyHash(key), publicKey: key.export({ type: 'spki', format: 'pem' }).toString() };
}
