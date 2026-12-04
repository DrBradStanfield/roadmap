// US-25 AC47: a pruned release folder still serves every bundle a phone asks for. A phone
// reads bridge-<id>/manifest.json, then fetches the one bundle it names, <sha256>.js
// (EngineUpdater.swift). Old bundles may go; the one the manifest names never may.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../engine-release');
const bridges = readdirSync(root).filter((name) => /^bridge-[0-9a-f]{16}$/.test(name));

describe('engine release folders (US-25 AC47)', () => {
  it('there is at least one bridge folder to check', () => {
    expect(bridges.length).toBeGreaterThan(0);
  });

  it.each(bridges)('%s holds the bundle its manifest names, with its size and hash', (bridge) => {
    const manifest = JSON.parse(readFileSync(join(root, bridge, 'manifest.json'), 'utf8'));
    expect(manifest.bridge).toBe(bridge.slice('bridge-'.length));
    const bytes = readFileSync(join(root, bridge, `${manifest.sha256}.js`));
    expect(bytes.length).toBe(manifest.size);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.sha256);
  });

  // A hand prune must not take these: phones need the signature, and `verify` reads built-from
  // (engine-release.yml). Only CI's sign job writes built-from. A new bridge's first release
  // from a Mac (release-engine.mjs, then sign-engine.mjs) writes the manifest, its bundle and
  // the signature but no built-from, so this test fails until the commit id is added by hand.
  it.each(bridges)('%s keeps its signature and built-from', (bridge) => {
    const files = readdirSync(join(root, bridge));
    expect(files).toContain('manifest.sig');
    expect(files).toContain('built-from');
  });
});
