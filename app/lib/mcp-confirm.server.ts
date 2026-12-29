import { eraseIdentityOf } from '../../packages/health-core/src/erase-identity';
import { MAX_APPROVAL_LENGTH } from '../../packages/health-core/src/mcp-tool-contract';
import { MCP_TOOLS } from '../../packages/health-core/src/mcp-tool-catalogue';
import type { ToolAnswer } from '../../packages/health-core/src/mcp-tools';
import { stableStringify, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { githubFiler } from './github-issues.server';
import { type AccessPayload, claimProposal, connectionKey } from './mcp-grants.server';
import { audienceFor, hash } from './mcp-seal.server';
import { SPENT_RECEIPT, earlyRefusal, issueProposal, openProposal, STEP_WINDOWS, PROPOSAL } from './mcp-step.server';
import type { McpConfirmReason } from './product-events.server';

const TWO_PHASE = new Map(MCP_TOOLS.flatMap((tool) => (tool.twoPhase ? [[tool.name, tool.canonicalArgs ?? ((args: unknown) => args)] as const] : [])));

export function isTwoPhase(name: string): boolean {
  return TWO_PHASE.has(name);
}

// The user's approval may differ between calls. Never hash, store or log it.
export function splitConfirm(args: unknown): { args: Record<string, unknown>; confirm: string | undefined; approval: string | undefined } {
  const { confirm, approval, ...rest } = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  return { args: rest, confirm: typeof confirm === 'string' ? confirm : undefined, approval: typeof approval === 'string' ? approval : undefined };
}

// Use the same filing check as the call so the receipt binds the prepared
// feedback title cut only where it is shown cut.
function callIdentity(token: AccessPayload, name: string, args: Record<string, unknown>): string {
  const canFile = githubFiler(token.provider, connectionKey(token)) !== null;
  return hash(`${name}\n${stableStringify(TWO_PHASE.get(name)!(args, canFile))}`);
}

// The server checks timing, connection and argument identity. It cannot verify
// the user's yes or stop a model from waiting or carrying a receipt across turns.
export function withProposal(token: AccessPayload, name: string, args: Record<string, unknown>, answer: ToolAnswer, issuedMs: number, file: RoadmapFile | undefined): ToolAnswer {
  if (answer.isError || !answer.pendingWrite) return answer;
  const { receipt: confirm, notBefore: confirmFrom } = issueProposal(callIdentity(token, name, args), hash(connectionKey(token)), audienceFor(token.clientId), issuedMs, file ? eraseIdentityOf(file) : '');
  const text =
    `PROPOSAL — nothing written yet. ${answer.text}\n\n` +
    `Show this to the user and WAIT for their own yes, in their own words; ask them to answer with a short sentence, not a bare “yes”, for example: Reply “Yes, apply this change” to go ahead (a client’s safety check may block a write approved by a bare “yes”); a client setting that skips its approval prompt is not their yes. ` +
    `Then call ${name} again with the same arguments, confirm set to the receipt below, and approval set to the user’s own words approving it, quoted exactly; ` +
    `it is valid from ${confirmFrom} for ${STEP_WINDOWS.proposal.ttlSeconds / 60} minutes and works once.\nconfirm: ${confirm}`;
  return { text, isError: false, structured: { ...(answer.structured as Record<string, unknown>), proposal: true, confirm, confirmFrom } };
}

export async function checkConfirm(token: AccessPayload, name: string, args: Record<string, unknown>, confirm: string, approval: string | undefined, now: string): Promise<{ text: string; confirmReason: McpConfirmReason } | { matchesErase: (file: RoadmapFile) => boolean }> {
  const nowMs = Date.parse(now);
  const conn = hash(connectionKey(token));
  const { ttlSeconds } = STEP_WINDOWS.proposal;
  // Give one answer for all MAC failures. Distinguishing them would tell
  // a forger which input to change.
  const invalid = { confirmReason: 'confirm-invalid', text: `That confirm receipt does not match these arguments on this connection, or is not ours. Nothing was written. Call ${name} again without confirm, with exactly what the user approved, to propose afresh.` } as const;
  // Check receipt shape before canonicalising. Refuse overly deep arguments without throwing.
  if (!PROPOSAL.test(confirm)) return invalid;
  let subject: string;
  try {
    subject = callIdentity(token, name, args);
  } catch {
    return invalid;
  }
  const opened = openProposal(confirm, subject, conn, audienceFor(token.clientId), nowMs);
  if (opened.status === 'invalid') return invalid;
  if (opened.status === 'expired') return { confirmReason: 'confirm-expired', text: `That confirm receipt has expired (${ttlSeconds / 60} minutes). Nothing was written. Call ${name} again without confirm to propose afresh.` };
  if (opened.status === 'early') return { confirmReason: 'confirm-early', text: earlyRefusal(opened.notBefore, nowMs) };
  const { matchesErase } = opened;
  if (!matchesErase) return invalid;
  // ChatGPT judges the call, so it must carry the user's words. Check after
  // the time window and before the claim so a missing quote spends no receipt.
  if (!approval?.trim()) {
    return { confirmReason: 'confirm-approval', text: `If the user has not yet answered the proposal in their own words, show it to them and end your turn. Otherwise quote the user’s approval: call ${name} again with the same arguments, confirm set to the same receipt, and approval set to the user’s own words approving this change, quoted from their message. Nothing was written.` };
  }
  if (approval.length > MAX_APPROVAL_LENGTH) {
    return { confirmReason: 'confirm-approval', text: `approval is at most ${MAX_APPROVAL_LENGTH} characters: quote only the user’s own words approving this change. Nothing was written.` };
  }
  const claim = await claimProposal(confirm, conn, ttlSeconds * 1000, nowMs);
  if (claim === 'spent') {
    const next = MCP_TOOLS.find(tool => tool.name === name)?.run === 'record-free'
      ? `Nothing was written. If the user wants another change, call ${name} again without confirm.`
      : SPENT_RECEIPT;
    return { confirmReason: 'confirm-spent', text: `That confirm receipt has already been used. ${next}` };
  }
  return claim === 'unavailable' ? { confirmReason: 'confirm-unavailable', text: 'The confirm could not be checked just now, so nothing was written. Try the same call once more in a minute. If it is then refused as already used, propose the change again.' } : { matchesErase: (file) => matchesErase(eraseIdentityOf(file)) };
}
