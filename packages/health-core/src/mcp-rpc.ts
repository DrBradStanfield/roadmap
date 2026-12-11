/**
 * One JSON-RPC dispatch, shared by both MCP servers (US-32).
 *
 * The hosted server (`app/lib/mcp.server.ts`) and the stdio server
 * (`tools/mcp-server.ts`) answer the same five methods in the same words. They
 * used to hold a copy each, and the copies had already drifted cosmetically —
 * which is how that kind of duplication announces itself. What actually
 * differs is small enough to hand in: how a protocol version is negotiated,
 * what the server calls itself, and what a tool call costs, guards and all.
 *
 * Nothing here reads the clock, the filesystem or the network.
 */
import { toolContent, type ToolAnswer } from './mcp-tools';
import { SERVER_VERSION } from './mcp-tool-contract';
import { MCP_PROMPTS, MCP_TOOLS } from './mcp-tool-catalogue';
import type { McpToolDefinition } from './mcp-tool-definition';

/** The revision both servers speak. The hosted one also accepts older ones. */
export const PROTOCOL_VERSION = '2025-11-25';

/** What both servers call themselves. One name, one version, one place. */
export const SERVER_INFO = { name: 'health-roadmap', title: 'Health by Dr Brad', version: SERVER_VERSION };

export type RpcId = string | number | null;

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

export function rpcResult(id: RpcId, value: unknown) {
  return { jsonrpc: '2.0', id, result: value };
}

export function rpcFailure(id: RpcId, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/**
 * A tool call's outcome as this layer needs it: an answer to wrap, or a
 * JSON-RPC error to report on this request's id. Each server catches its own
 * failures — a storage failure is words the user can act on, a bug in us is
 * `-32603` — and hands back whichever it decided on.
 */
export type RpcToolOutcome = { answer: ToolAnswer } | { errorMessage: string };

export interface RpcSurface {
  /** The revision to answer with, given what the client asked for. */
  protocolVersion(asked: string): string;
  serverInfo: { name: string; title: string; version: string };
  instructions: string;
  /** The tools to list; absent, `MCP_TOOLS`. The hosted server adds its knowledge tools behind a switch (US-41 AC6). */
  tools?: readonly McpToolDefinition[];
  callTool(name: string, args: unknown): Promise<RpcToolOutcome>;
}

/**
 * Answer one message, or `null` for a notification. Nothing is remembered
 * between messages: a client that skips `initialize` is served anyway, which
 * is what the next protocol revision expects.
 */
export async function dispatchRpc(incoming: unknown, surface: RpcSurface): Promise<object | null> {
  // Valid JSON that is not an object is not a request, and must not fall
  // through as a notification: a client that sent a batch — removed from MCP
  // after 2025-03 — would wait forever on the silence.
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return rpcFailure(null, INVALID_REQUEST, 'A request must be a JSON object');
  }
  const message = incoming as { id?: unknown; method?: unknown; params?: unknown };
  // JSON-RPC 2.0 allows a string, a number or null as an id; anything else is
  // refused before any method runs, on id null as the spec says (US-32 AC68).
  if (message.id !== undefined && message.id !== null && typeof message.id !== 'string' && typeof message.id !== 'number') {
    return rpcFailure(null, INVALID_REQUEST, 'A request must be a JSON object');
  }
  const id = (message.id ?? null) as RpcId;
  const isNotification = message.id === undefined;
  const method = typeof message.method === 'string' ? message.method : '';
  const params = (message.params ?? {}) as Record<string, unknown>;
  // A notification is never answered, and never runs a tool: the result would
  // have nowhere to go (US-32 AC55).
  if (isNotification) return null;
  if (!method) return rpcFailure(id, INVALID_REQUEST, 'A request needs a method');

  switch (method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return rpcResult(id, {
        protocolVersion: surface.protocolVersion(asked),
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: surface.serverInfo,
        instructions: surface.instructions,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      // Only the MCP Tool fields this server uses go on the wire, named one by
      // one: `cost`, `run`, `imports`, `twoPhase`, `nudge` and `canonicalArgs`
      // are how it runs a tool, not tool facts (US-32 AC51). Anthropic's directory
      // reads the title from `annotations` (ToolAnnotations.title), so it is
      // copied there from the one display title (US-32 AC50).
      return rpcResult(id, {
        tools: (surface.tools ?? MCP_TOOLS).map(({ name, _meta, title, description, inputSchema, outputSchema, annotations }) =>
          ({ name, _meta, title, description, inputSchema, outputSchema, annotations: { ...annotations, title } })),
      });
    case 'prompts/list':
      return rpcResult(id, { prompts: MCP_PROMPTS.map(({ name, title }) => ({ name, title })) });
    case 'prompts/get': {
      const prompt = MCP_PROMPTS.find((candidate) => candidate.name === params.name);
      if (!prompt) return rpcFailure(id, INVALID_PARAMS, `No prompt named ${String(params.name ?? '')}`);
      return rpcResult(id, { messages: [{ role: 'user', content: { type: 'text', text: prompt.text } }] });
    }
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      if (!name) return rpcFailure(id, INVALID_PARAMS, 'tools/call needs a tool name');
      const outcome = await surface.callTool(name, params.arguments);
      return 'answer' in outcome
        ? rpcResult(id, toolContent(outcome.answer))
        : rpcFailure(id, INTERNAL_ERROR, outcome.errorMessage);
    }
    default:
      return rpcFailure(id, METHOD_NOT_FOUND, `Unknown method ${method}`);
  }
}
