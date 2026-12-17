// US-32 AC72. The switch controls chain starts and whether late use ends a chain.
import { createHmac } from 'node:crypto';
import { clientHmacKey } from './mcp-config.server';
import { ACCESS_LIFETIME_SECONDS, REFRESH_LIFETIME_SECONDS, warnUnavailable, type RefreshPayload, type Rotation } from './mcp-grants.server';
import { sha256Hex } from './mcp-seal.server';
import { DAY_MS } from './rate-limiter';
import { CLAIM_TIMEOUT_MS, sweepSingleUse } from './single-use-claims.server';
import { supabaseAdmin } from './supabase-client.server';

export function rotationEnabled(): boolean {
  return process.env.MCP_REFRESH_ROTATION === 'on';
}

// All equivalent old seals share generation zero, even across seal-key changes.
function legacyChain({ clientId, provider, exp, rt, rv }: RefreshPayload): string {
  return createHmac('sha256', clientHmacKey())
    .update(JSON.stringify(['mcp-refresh-v1', clientId, provider, exp, rv === undefined ? ['rt', rt] : ['rv', rv]]))
    .digest('hex');
}

const endedKey = (chain: string) => sha256Hex('mcp-refresh-ended ' + chain);
const generationKey = (chain: string, n: number) => sha256Hex('mcp-refresh ' + chain + ' ' + n);

// Round up through the last access hour. Sweep both kinds at most hourly per machine.
const keepMs = Math.ceil((REFRESH_LIFETIME_SECONDS + ACCESS_LIFETIME_SECONDS) * 1000 / DAY_MS) * DAY_MS;
let nextSweep = 0;
function sweepDue() {
  const now = Date.now();
  if (now < nextSweep) return;
  nextSweep = now + 3_600_000;
  void sweepSingleUse('mcp-refresh', keepMs);
  void sweepSingleUse('mcp-refresh-ended', keepMs);
}

function unavailable() {
  warnUnavailable('mcp_refresh');
  return 'unavailable' as const;
}

export async function rotateRefresh(token: RefreshPayload): Promise<{ rotation: Rotation; late: boolean } | 'ended' | 'expired' | 'replay' | 'unavailable'> {
  if (!supabaseAdmin) return unavailable();
  try {
    const chain = token.chain ?? legacyChain(token);
    const generation = token.generation ?? 0;
    const { data, error } = await supabaseAdmin.rpc('mcp_rotate_refresh', {
      p_ended: endedKey(chain),
      p_current: generationKey(chain, generation),
      p_next: generationKey(chain, generation + 1),
      p_exp: token.exp,
      p_end: rotationEnabled(),
    }).abortSignal(AbortSignal.timeout(CLAIM_TIMEOUT_MS));
    if (error !== null) return unavailable();
    sweepDue();
    if (data === 'allow' || data === 'late') {
      return { rotation: { chain, generation: generation + 1 }, late: data === 'late' };
    }
    if (data === 'ended' || data === 'expired' || data === 'replay') return data;
  } catch {
    // A lost reply may follow a committed decision. Retry the same generation.
  }
  return unavailable();
}

export async function checkWriteChain(chain: string) {
  if (!supabaseAdmin) return unavailable();
  try {
    const key = endedKey(chain);
    const { data, error } = await supabaseAdmin.from('single_use_claims').select('key')
      .eq('key', key).abortSignal(AbortSignal.timeout(CLAIM_TIMEOUT_MS));
    if (error !== null || !Array.isArray(data)) return unavailable();
    if (!data.length) return 'allow';
    if (data.length === 1 && data[0]?.key === key) return 'ended';
  } catch {
    // Refuse before spending a receipt or contacting a provider.
  }
  return unavailable();
}
