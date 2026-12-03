// US-25 AC38 (lead I-3): the iPhone's Sync screen has words for every cloud failure kind the
// engine sends. The engine names them in cloud-adapters.ts (FAILURE_KINDS); Swift reads them into
// SyncProblem.Kind and shows "could not be reached" for a word it does not know. This fails when
// the two lists drift.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FAILURE_KINDS } from './cloud-adapters';
import { CLOUD_REASON } from './contract';

const swift = readFileSync(join(__dirname, '../HealthRoadmap/Sync/SyncProblem.swift'), 'utf8');

/** Kinds the app raises itself, never from the engine: 'busy' is CloudConnection.swift's open that kept moving. */
const APP_ONLY = ['busy'];

/** The raw values of `enum Kind: String`'s cases: `case x = "raw"`, or the case's own name. */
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
