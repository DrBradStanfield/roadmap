// US-25 AC31: the iPhone's token refresh waits as long as the web's. The refresh runs in
// Swift (OAuthClient), outside the engine, so the number is written twice; this fails
// if the Swift copy drifts from TRANSFER_DEADLINE_MS.tokenRefresh.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRANSFER_DEADLINE_MS } from '../../packages/health-core/src/transfer-deadline';

const swift = readFileSync(join(__dirname, '../HealthRoadmap/Sync/OAuthClient.swift'), 'utf8');

describe('US-25 AC31: the phone refresh deadline matches the web', () => {
  it('OAuthClient.refreshDeadline is TRANSFER_DEADLINE_MS.tokenRefresh in seconds', () => {
    const seconds = swift.match(/static let refreshDeadline: TimeInterval = ([\d.]+)/)?.[1];
    expect(seconds, 'OAuthClient.swift declares refreshDeadline').toBeDefined();
    expect(Number(seconds) * 1000).toBe(TRANSFER_DEADLINE_MS.tokenRefresh);
  });

  it('the refresh grant is the call that carries it', () => {
    expect(swift).toMatch(/"grant_type": "refresh_token"[\s\S]{0,200}timeout: Self\.refreshDeadline/);
  });
});
