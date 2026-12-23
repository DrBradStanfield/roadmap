import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FAILURE_KINDS } from './cloud-words';
import { CLOUD_REASON } from './contract';

const swift = readCode(join(__dirname, '../HealthRoadmap/Sync/SyncProblem.swift'));

// 'busy' means the cloud connection kept changing during open.
const APP_ONLY = ['busy'];

function swiftKinds(source: string): string[] {
  const body = source.match(/enum Kind: String[^{]*\{([\s\S]*?)\n\s*\}/)?.[1] ?? '';
  return [...body.matchAll(/^\s*case (\w+)(?: = "([^"]+)")?\s*$/gm)].map(([, name, raw]) => raw ?? name);
}

describe('US-25 AC38: SyncProblem.Kind matches the engine failure kinds', () => {
  it('Swift holds every engine kind, and only the app-only ones beside them', () => {
    expect(swiftKinds(swift).sort()).toEqual([...FAILURE_KINDS, ...APP_ONLY].sort());
  });

  it('each engine kind is a cloud reason in the bridge contract', () => {
    for (const kind of FAILURE_KINDS) expect(CLOUD_REASON.options).toContain(kind);
  });

  it('the reader takes both case forms and stops at the enum', () => {
    const source = 'enum Kind: String, CaseIterable {\n    /// a\n    case signIn = "sign-in"\n    case unreachable\n}\nenum Other { case x }\n';
    expect(swiftKinds(source)).toEqual(['sign-in', 'unreachable']);
  });
});
