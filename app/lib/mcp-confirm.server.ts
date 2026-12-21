/**
 * Two calls for the permanent tools on the hosted server (US-36 AC9): the
 * proposal receipt the first call answers with, and the gate the second call
 * passes. Split from `mcp.server.ts`, which runs the call.
 */
import { eraseIdentityOf } from '../../packages/health-core/src/erase-identity';
import { MAX_APPROVAL_LENGTH } from '../../packages/health-core/src/mcp-tool-contract';
import { MCP_TOOLS } from '../../packages/health-core/src/mcp-tool-catalogue';
import type { ToolAnswer } from '../../packages/health-core/src/mcp-tools';
import { stableStringify, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { githubFiler } from './github-issues.server';
import { type AccessPayload, claimProposal, connectionKey } from './mcp-grants.server';
import { audienceFor, hash } from './mcp-seal.server';
import { earlyRefusal, issueProposal, openProposal, STEP_WINDOWS, PROPOSAL } from './mcp-step.server';
import type { McpConfirmReason } from './product-events.server';

/** The tools that take two calls here (US-36 AC9), and how each names its arguments for the receipt — off their own declarations. */
const TWO_PHASE = new Map(MCP_TOOLS.flatMap((tool) => (tool.twoPhase ? [[tool.name, tool.canonicalArgs ?? ((args: unknown) => args)] as const] : [])));

/** Whether a tool takes two calls here: the table read-only, for the call and its counter. */
export function isTwoPhase(name: string): boolean {
  return TWO_PHASE.has(name);
}

// ---------------------------------------------------------------------------
// Two-phase for the permanent tools (US-36 AC9)
// ---------------------------------------------------------------------------

/**
 * `confirm` and `approval` apart from the rest, which is what the tool sees and
 * what the receipt binds: the user's words may differ between two honest
 * calls, and they are never hashed, stored or logged.
 */
export function splitConfirm(args: unknown): { args: Record<string, unknown>; confirm: string | undefined; approval: string | undefined } {
  const { confirm, approval, ...rest } = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  return { args: rest, confirm: typeof confirm === 'string' ? confirm : undefined, approval: typeof approval === 'string' ? approval : undefined };
}

/**
 * The identity of a call, for the receipt: the tool and its arguments as the
 * tool declares them canonical (`report_feedback`: the PREPARED text, so a
 * small model that re-emits its report with different spacing still
 * confirms while the title fits the cut, review 2.2), keys sorted at every depth. Whether this server files
 * is the same test the call makes, so the title is cut only where it is shown cut.
 */
function callIdentity(token: AccessPayload, name: string, args: Record<string, unknown>): string {
  const canFile = githubFiler(token.provider, connectionKey(token)) !== null;
  return hash(`${name}\n${stableStringify(TWO_PHASE.get(name)!(args, canFile))}`);
}

/**
 * The first call's answer: what the tool would have done, and the receipt to
 * do it with. Only a call that would have WRITTEN gets one — a refusal is a
 * refusal, and `update_profile` that changes nothing has nothing to confirm.
 *
 * What the server can see is time and argument identity, so that is what it
 * enforces: a permanent write takes two calls, identical arguments, the same
 * connection, at least `STEP_WINDOWS.proposal.nbfSeconds` apart (a chained
 * call lands in under two; a person's yes takes longer) and inside its
 * `ttlSeconds`. It cannot see the user's yes, stop an assistant with a code
 * tool from sleeping, or a receipt held into the next turn; what it buys is a
 * proposal in the transcript before the write, the client's approval prompt
 * twice, and a second call an injected model has to emit.
 */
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

/**
 * The second call's gate: the receipt — ours, for this tool, these arguments
 * and this connection, inside its window — then the user's quoted approval,
 * then the receipt unused. Every failure is worded; an early call is told when
 * to come back and not to spin.
 */
export async function checkConfirm(token: AccessPayload, name: string, args: Record<string, unknown>, confirm: string, approval: string | undefined, now: string): Promise<{ text: string; confirmReason: McpConfirmReason } | { matchesErase: (file: RoadmapFile) => boolean }> {
  const nowMs = Date.parse(now);
  const conn = hash(connectionKey(token));
  const { ttlSeconds } = STEP_WINDOWS.proposal;
  // One answer for a receipt that is not ours, for other arguments, another tool or another connection:
  // the MAC covers all of them, and telling them apart would tell a forger which input to change.
  const invalid = { confirmReason: 'confirm-invalid', text: `That confirm receipt does not match these arguments on this connection, or is not ours. Nothing was written. Call ${name} again without confirm, with exactly what the user approved, to propose afresh.` } as const;
  // The receipt's shape first: arguments are only canonicalised for a receipt that could be ours,
  // and arguments too deep to canonicalise are refused in words, never thrown.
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
  // ChatGPT's safety layer judges the call, not the chat (2026-10-07), so the call carries the user's words.
  // After the window checks, so a chained call is told to wait rather than to quote; before the claim, so a
  // missing quote spends no receipt and, like every refusal here, costs nothing.
  if (!approval?.trim()) {
    return { confirmReason: 'confirm-approval', text: `If the user has not yet answered the proposal in their own words, show it to them and end your turn. Otherwise quote the user’s approval: call ${name} again with the same arguments, confirm set to the same receipt, and approval set to the user’s own words approving this change, quoted from their message. Nothing was written.` };
  }
  if (approval.length > MAX_APPROVAL_LENGTH) {
    return { confirmReason: 'confirm-approval', text: `approval is at most ${MAX_APPROVAL_LENGTH} characters: quote only the user’s own words approving this change. Nothing was written.` };
  }
  const claim = await claimProposal(confirm, conn, ttlSeconds * 1000, nowMs);
  if (claim === 'spent') return { confirmReason: 'confirm-spent', text: `That confirm receipt has already been used. Nothing was written. If the user wants another change, call ${name} again without confirm.` };
  return claim === 'unavailable' ? { confirmReason: 'confirm-unavailable', text: 'The confirm could not be checked just now, so nothing was written. Try the same call once more in a minute. If it is then refused as already used, propose the change again.' } : { matchesErase: (file) => matchesErase(eraseIdentityOf(file)) };
}
