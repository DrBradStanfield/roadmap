/** Use deep imports into health-core, not `@roadmap/health-core`: the Fly Docker
 *  build has no workspace symlink. */
import { RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';
import { latestDayOnEarth } from '../../packages/health-core/src/merge';
import { DropboxAdapter } from '../../packages/health-core/src/dropbox-rest';
import { DriveAdapter } from '../../packages/health-core/src/drive-rest';
import { recordSync } from '../../packages/health-core/src/roadmap-doc';
import { LANDED_HINT, StorageError, type StorageAdapter, type StoredFile } from '../../packages/health-core/src/adapter';
import { accessRefused, describeStorageFailure, isStorageFailure, untouched } from '../../packages/health-core/src/sync-manager';
import { mayHaveLanded } from '../../packages/health-core/src/write-refusal';
import { type GuardRefusal, isToolName, RECORD_FREE_TOOLS, runToolOverSync, type ToolAnswer } from '../../packages/health-core/src/mcp-tools';
import { DOCUMENT_TEXT_NOTE, OPEN_SOURCE_NOTE, SI_NOTE } from '../../packages/health-core/src/mcp-tool-contract';
import { folderNudge } from '../../packages/health-core/src/mcp-import';
import { MCP_TOOLS } from '../../packages/health-core/src/mcp-tool-catalogue';
import { dispatchRpc, INVALID_REQUEST, PROTOCOL_VERSION, rpcFailure, SERVER_INFO, type RpcToolOutcome } from '../../packages/health-core/src/mcp-rpc';
import { importFilesBucket } from '../../packages/health-core/src/product-events';
import { isRefusalReason, MCP_KNOWLEDGE_TOOL_NAMES, MCP_TOOL_NAMES, type McpRefusalReason, type McpToolName } from '../../packages/health-core/src/mcp-vocab';
import { KNOWN_CLIENTS, type McpClientLabel } from './mcp-clients.server';
import { cappedBody } from './capped-body.server';
import { hostedImporter, type HostedWiring } from './mcp-import.server';
import { callKnowledgeTool, isKnowledgeTool, KNOWLEDGE_NOTE, KNOWLEDGE_TOOLS, knowledgeToolsEnabled, NOTICE } from './mcp-knowledge.server';
import { type McpConfirmReason, recordServerEvent } from './product-events.server';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { githubFiler } from './github-issues.server';
import { isMcpEnabled, issuer } from './mcp-config.server';
import { checkWriteChain } from './mcp-rotation.server';
import { type AccessPayload, allowKnowledgeCall, allowToolCall, chargeWrites, connectionKey, grantLive, grantRefreshToken, WRITE_COST } from './mcp-grants.server';
import { type McpProvider, providerAccessToken, providerLabel } from './mcp-providers.server';
import { checkCorrection, checkProfileUpdate, MAX_CORRECTION_AGE_DAYS } from './mcp-corrections.server';
import { unpackSealed } from './mcp-seal.server';
import { clockFrom } from './mcp-step.server';
import { checkConfirm, isTwoPhase, splitConfirm, withProposal } from './mcp-confirm.server';

const RPC_BODY_CAP = 1024 * 1024;

const SUPPORTED_PROTOCOLS = new Set([PROTOCOL_VERSION, '2025-06-18', '2025-03-26']);

export const INSTRUCTIONS =
  'These tools read and write ONE health record — the user’s own file in their own cloud folder. Read before ' +
  'you write: values are slotted one per metric per day, and a day that already holds a value is corrected, ' +
  'never added to twice. No value is ever deleted; a superseded row stays as "entered-in-error". Correcting a ' +
  'value is permanent and needs the value you expect to find, so read the record first and correct only what ' +
  'the user asked you to. The plan from get_plan is educational, not medical advice, and its hedged wording ' +
  'and citations are calibrated — pass them on as written. import_documents reads lab files from the Dropbox folder and ' +
  'writes nothing to the record until its commit, which needs the user’s own confirmation of what it found, quoted as approval; a file dropped into the chat ' +
  'is read by you and filed through file_results the same way. correct_value, update_profile and report_feedback are ' +
  'permanent, so here they take two calls: the first answers with a confirm receipt, and only the second, after the user’s ' +
  'own yes and carrying their words as approval, does it.' + DOCUMENT_TEXT_NOTE + SI_NOTE + OPEN_SOURCE_NOTE;

export const FOLDER_LIST_TIMEOUT_MS = 2_000;
export const FOLDER_LIST_MAX_ENTRIES = 200;

export type AdapterFactory = (provider: McpProvider, accessToken: string) => StorageAdapter;

// Tool arguments must never select the user, record file or provider.
// The sealed bearer token selects the provider.
const REAL_ADAPTER: AdapterFactory = (provider, token) =>
  provider === 'google' ? new DriveAdapter(token) : new DropboxAdapter(token);

type EndpointWiring = HostedWiring & { makeAdapter?: AdapterFactory; clock?: () => number };
type CallWiring = EndpointWiring & { clock: () => number };

function refuse(text: string, reason: McpRefusalReason = 'other'): ToolAnswer {
  return { text, isError: true, reason };
}

/** Read from `tool.cost`, never `annotations` (untrusted client hints). */
const WRITE_COSTS = new Map(
  MCP_TOOLS.flatMap((tool) => (tool.cost === 'none' ? [] : [[tool.name, WRITE_COST[tool.cost]] as const])),
);
const NUDGED = new Map(MCP_TOOLS.flatMap((tool) => (tool.nudge ? [[tool.name, tool.nudge === true ? () => true : tool.nudge] as const] : [])));

// Charge before tool execution to prevent free expectedValue probes. Guard refusals precede charging.
function beforeHostedCall(token: AccessPayload, name: string, file: RoadmapFile, args: unknown, now: string, charge = true): GuardRefusal | null {
  if (name === 'correct_value') {
    const refusal = checkCorrection(file, args, now);
    if (refusal) return refusal;
  }
  if (name === 'update_profile') {
    const refusal = checkProfileUpdate(args, file);
    if (refusal) return refusal;
  }
  return charge ? chargeTool(token, name) : null;
}

function chargeTool(token: AccessPayload, name: string): GuardRefusal | null {
  const cost = WRITE_COSTS.get(name);
  if (cost === undefined) return null;
  const spent = chargeWrites(connectionKey(token), cost);
  return spent === null ? null : { text: spent, reason: 'allowance' };
}

/** Never bypass `SyncManager`: conditional writes stop a stale write resurrecting an erased record. */
async function callHostedTool(
  token: AccessPayload, name: string, args: unknown, now: string, wiring: CallWiring,
): Promise<ToolAnswer & { confirmReason?: McpConfirmReason }> {
  if (!isToolName(name)) return refuse(`No tool named ${name}.`, 'malformed');
  let opened: RoadmapFile | undefined;
  const twoPhase = isTwoPhase(name) ? splitConfirm(args) : null;
  let matchesErase: ((file: RoadmapFile) => boolean) | undefined;
  if (twoPhase) {
    args = twoPhase.args;
    if (twoPhase.confirm !== undefined) {
      const checked = await checkConfirm(token, name, twoPhase.args, twoPhase.confirm, twoPhase.approval, now);
      if ('text' in checked) return { ...refuse(checked.text, 'confirm'), confirmReason: checked.confirmReason };
      matchesErase = checked.matchesErase;
    }
  }
  // A verified confirmation was charged at proposal. The proposal must save nothing.
  const charge = matchesErase === undefined;

  const provider = providerLabel(token.provider);

  let accessToken = '';
  // Feedback must work without a provider token. Charge it separately because it skips beforeCall.
  if (RECORD_FREE_TOOLS.has(name)) {
    const refusal = charge ? chargeTool(token, name) : null;
    if (refusal) return { ...refusal, isError: true };
  } else {
    const minted = await providerAccessToken(token.provider, grantRefreshToken(token));
    if (!minted) {
      return refuse(
        `${provider} would not renew this connection, so nothing was read and nothing was written. Either the user ` +
          `disconnected the app or ${provider} could not be reached; ask them to try again, and to reconnect if it persists.`,
        'no-record',
      );
    }
    accessToken = minted;
  }

  const adapter = (wiring.makeAdapter ?? REAL_ADAPTER)(token.provider, accessToken);
  const importer = hostedImporter({ token, adapter, client: mcpClientLabel(token.clientId), maxCorrectionAgeDays: MAX_CORRECTION_AGE_DAYS, extract: wiring.extract, clock: wiring.clock });
  // Dropbox only: Drive's `drive.file` scope cannot see user-dropped files.
  const listing = token.provider === 'dropbox' && NUDGED.get(name)?.((args ?? {}) as Record<string, unknown>) && adapter.list
    ? adapter.list('', AbortSignal.timeout(FOLDER_LIST_TIMEOUT_MS), FOLDER_LIST_MAX_ENTRIES).catch(() => null)
    : null;
  try {
    const answer = await runToolOverSync(recordSync(adapter, 'mcp', now), name, args, now, {
      onLoad: (file) => { opened = file; },
      beforeCall: (file) => matchesErase && !matchesErase(file)
        ? { reason: 'value-changed', text: RECORD_CHANGED_SINCE_ASKED }
        : beforeHostedCall(token, name, file, args, now, charge),
      dryRun: twoPhase !== null && charge,
      // The user’s timezone is unknown. Allow the latest day reached anywhere on Earth.
      latestDay: latestDayOnEarth(now),
      savedNote: () => `Saved to the user’s ${provider}.`,
      fileFeedback: name === 'report_feedback' ? (githubFiler(token.provider, connectionKey(token)) ?? undefined) : undefined,
      importer,
    });
    if (importer.claimFailure) return { ...answer, reason: 'confirm', confirmReason: importer.claimFailure };
    if (twoPhase && charge) return withProposal(token, name, twoPhase.args, answer, wiring.clock(), opened);
    const listed = listing && !answer.isError ? await listing : null;
    return listed && opened ? withFolderNudge(answer, listed, opened) : answer;
  } catch (error) {
    // Never log these errors. They can contain health data.
    if (!isStorageFailure(error)) throw error;
    const reason = error instanceof StorageError ? error.reason : undefined;
    const needsUser = accessRefused(reason) || reason === 'storage-full' || reason === 'reconnect' || reason === 'writes-stopped';
    const retry = !importer.released ? '' : needsUser
      ? ' Once that is fixed, the same receipt still works within its original hour.'
      : ' Try the commit again with the same receipt in a minute.';
    if (error instanceof StorageError && (accessRefused(reason) || (!importer.released && reason === 'storage-full' && error.status === 403))) {
      return refuse(accessRefusedText(error, provider, opened !== undefined) + retry, 'no-record');
    }
    if (importer.released && error instanceof StorageError && reason === 'storage-full' && !error.hint) {
      return refuse(`${provider} is full. Nothing was written. Ask the user to free up space.${retry}`, 'no-record');
    }
    const failed = describeStorageFailure(error, `The record in ${provider}`);
    return refuse(`${failed.message}. ${failed.hint}${retry}`, 'no-record');
  }
}

function accessRefusedText(error: StorageError, provider: string, loaded: boolean): string {
  // A refused verify read can follow a successful upload. Reconnect and read before retrying.
  if (mayHaveLanded(error)) {
    const failed = describeStorageFailure(error, `The record in ${provider}`);
    return `${failed.message}. ${failed.hint}`;
  }
  return (
    `${provider} refused this connection’s access to the record. ${loaded ? 'Nothing was written' : untouched(error)}. ` +
    'Ask the user to reconnect the connector, which grants it again.'
  );
}

/** Re-serialize `structured` into `text` for older clients that parse `text` as JSON. */
function withFolderNudge(answer: ToolAnswer, listed: StoredFile[], file: RoadmapFile): ToolAnswer {
  const folder = folderNudge(file, listed.map((entry) => entry.name));
  if (!folder) return answer;
  void recordServerEvent('mcp_import', { route: 'dropbox', phase: 'nudge', files: importFilesBucket(folder.unimported.length) });
  const structured = { ...(answer.structured as Record<string, unknown>), folder };
  return { ...answer, structured, text: JSON.stringify(structured) };
}

// Identify the assistant only by its pinned label. Client IDs are caller-chosen text.
export function mcpClientLabel(clientId: string): McpClientLabel {
  return KNOWN_CLIENTS.get(clientId)?.label ?? 'other';
}

function countToolCall(
  clientId: string,
  tool: string,
  outcome: 'ok' | 'refused' | 'error',
  refusal: { reason?: unknown; confirmReason?: McpConfirmReason } = {},
  step?: 'propose' | 'confirm',
): void {
  // Drop unpublished names so free text never enters telemetry counters.
  const published: readonly string[] = knowledgeToolsEnabled() ? [...MCP_TOOL_NAMES, ...MCP_KNOWLEDGE_TOOL_NAMES] : MCP_TOOL_NAMES;
  if (!published.includes(tool)) return;
  // Map unknown refusal reasons to 'other' so free text never reaches telemetry.
  const why = outcome === 'refused' ? { reason: isRefusalReason(refusal.reason) ? refusal.reason : 'other', ...(refusal.confirmReason ? { confirmReason: refusal.confirmReason } : null) } : null;
  void recordServerEvent('mcp_tool_call', { tool: tool as McpToolName, client: mcpClientLabel(clientId), outcome, ...why, ...(step ? { step } : null) });
}

function stepOf(name: string, args: unknown): 'propose' | 'confirm' | undefined {
  if (!isTwoPhase(name)) return undefined;
  return splitConfirm(args).confirm === undefined ? 'propose' : 'confirm';
}

function writesRecord(name: string, args: unknown): boolean {
  if (!isToolName(name) || RECORD_FREE_TOOLS.has(name) || !WRITE_COSTS.has(name)) return false;
  if (isTwoPhase(name)) return stepOf(name, args) === 'confirm';
  if (MCP_TOOLS.find(tool => tool.name === name)?.imports) {
    return typeof args === 'object' && args !== null && 'commit' in args;
  }
  return true;
}

function hostedSurface(token: AccessPayload, now: string, wiring: CallWiring) {
  const knowledge = knowledgeToolsEnabled();
  let ended = false;
  return {
    get ended() { return ended; },
    protocolVersion: (asked: string) => (SUPPORTED_PROTOCOLS.has(asked) ? asked : PROTOCOL_VERSION),
    serverInfo: SERVER_INFO,
    instructions: knowledge ? INSTRUCTIONS + KNOWLEDGE_NOTE : INSTRUCTIONS,
    tools: knowledge ? [...MCP_TOOLS, ...KNOWLEDGE_TOOLS] : undefined,
    async callTool(name: string, args: unknown): Promise<RpcToolOutcome> {
      // Do not count rate-limited calls; a looping client would flood the telemetry counter.
      const library = knowledge && isKnowledgeTool(name);
      if (!allowToolCall(connectionKey(token)) || (library && !allowKnowledgeCall(connectionKey(token)))) {
        const text = 'Too many tool calls from this connection in the last minute. Wait a moment, then try again.';
        return { answer: { text: library ? `${NOTICE}\n\n${text}` : text, isError: true } };
      }
      if (token.chain && writesRecord(name, args)) {
        const decision = await checkWriteChain(token.chain);
        if (decision === 'ended') {
          ended = true;
          return { errorMessage: 'Please reconnect' };
        }
        if (decision === 'unavailable') {
          const answer = refuse('The connection could not be checked. Nothing was written. Try again shortly.');
          countToolCall(token.clientId, name, 'refused', answer, stepOf(name, args));
          return { answer };
        }
      }
      // Internal failures need a JSON-RPC error with this request’s id, never HTTP 500.
      try {
        const answer = library ? callKnowledgeTool(name, args) : await callHostedTool(token, name, args, now, wiring);
        countToolCall(token.clientId, name, answer.isError ? 'refused' : 'ok', answer, stepOf(name, args));
        return { answer };
      } catch (error) {
        countToolCall(token.clientId, name, 'error', {}, stepOf(name, args));
        if (error && typeof error === 'object' && mayHaveLanded(error)) return { errorMessage: LANDED_HINT };
        return { errorMessage: 'That tool failed inside this server. Nothing was written.' };
      }
    },
  };
}

/** MCP clients are servers, not browsers: reject foreign Origin headers and never emit CORS. */
export function originRejected(request: Request): boolean {
  const origin = request.headers.get('Origin');
  return origin !== null && origin !== issuer();
}

// Claude ignores WWW-Authenticate on 200. Return 401 with the resource metadata URL.
export function unauthorized(): Response {
  return Response.json(
    { error: 'invalid_token', error_description: 'A bearer token is required' },
    {
      status: 401,
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${issuer()}/.well-known/oauth-protected-resource/mcp"`,
      },
    },
  );
}

function bearer(request: Request): string | null {
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  return match ? match[1].trim() : null;
}

export async function mcpEndpoint(request: Request, now = new Date().toISOString(), wiring: EndpointWiring = {}): Promise<Response> {
  const clock = wiring.clock ?? clockFrom(now);
  if (!isMcpEnabled()) return new Response('Not found', { status: 404 });
  if (originRejected(request)) return new Response('Forbidden', { status: 403 });
  if (request.method !== 'POST') {
    return Response.json({ error: 'Use POST' }, { status: 405, headers: { Allow: 'POST' } });
  }

  const presented = bearer(request);
  if (!presented) return unauthorized();
  const token = unpackSealed<AccessPayload>('access', presented);
  if (!token) return unauthorized();
  // Check before dispatch so revoked reviewer grants fail initialize and tools/list too.
  if (!grantLive(token)) return unauthorized();

  const text = await cappedBody(request, RPC_BODY_CAP);
  if (text === null) {
    return Response.json(rpcFailure(null, INVALID_REQUEST, 'That request body is too large'), { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(rpcFailure(null, INVALID_REQUEST, 'Not valid JSON'), { status: 400 });
  }

  const surface = hostedSurface(token, now, { ...wiring, clock });
  const answer = await dispatchRpc(body, surface);
  if (surface.ended) return unauthorized();
  if (!answer) return new Response(null, { status: 202 });
  return Response.json(answer);
}
