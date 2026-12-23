// US-25 AC31: the iPhone's token refresh waits as long as the web's. The refresh runs in
// Swift (OAuthClient), outside the engine, so the number is written twice; this fails
// if the Swift copy drifts from TRANSFER_DEADLINE_MS.tokenRefresh.
import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRANSFER_DEADLINE_MS } from '../../packages/health-core/src/transfer-deadline';

const swift = readCode(join(__dirname, '../HealthRoadmap/Sync/OAuthClient.swift'));

/** The declared seconds, only when a plain number is the whole right-hand side of its line. */
const declaredSeconds = (source: string): string | undefined =>
  source.match(/static let refreshDeadline: TimeInterval = (\d+(?:\.\d+)?)[ \t]*$/m)?.[1];

describe('US-25 AC31: the phone refresh deadline matches the web', () => {
  it('OAuthClient.refreshDeadline is TRANSFER_DEADLINE_MS.tokenRefresh in seconds', () => {
    const seconds = declaredSeconds(swift);
    expect(seconds, 'OAuthClient.swift declares refreshDeadline as a plain number').toBeDefined();
    expect(Number(seconds) * 1000).toBe(TRANSFER_DEADLINE_MS.tokenRefresh);
  });

  it('the matcher takes only a whole literal, never the first number of an expression', () => {
    const line = (rhs: string) => `    static let refreshDeadline: TimeInterval = ${rhs}\n`;
    expect(declaredSeconds(line('5'))).toBe('5');
    expect(declaredSeconds(line('2.5'))).toBe('2.5');
    expect(declaredSeconds(line('5 * 2'))).toBeUndefined();
    expect(declaredSeconds(line('5_000 / 1000'))).toBeUndefined();
    expect(declaredSeconds(line('5 // seconds'))).toBeUndefined();
  });

  it('the refresh grant is the call that carries it', () => {
    expect(swift).toMatch(/"grant_type": "refresh_token"[\s\S]{0,200}timeout: Self\.refreshDeadline/);
  });
});
