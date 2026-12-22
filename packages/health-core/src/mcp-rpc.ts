import { toolContent, type ToolAnswer } from './mcp-tools';
import { SERVER_VERSION } from './mcp-tool-contract';
import { MCP_PROMPTS, MCP_TOOLS } from './mcp-tool-catalogue';
import type { McpToolDefinition } from './mcp-tool-definition';

export const PROTOCOL_VERSION = '2025-11-25';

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

export type RpcToolOutcome = { answer: ToolAnswer } | { errorMessage: string };

export interface RpcSurface {
  protocolVersion(asked: string): string;
  serverInfo: { name: string; title: string; version: string };
  instructions: string;
  tools?: readonly McpToolDefinition[];
  callTool(name: string, args: unknown): Promise<RpcToolOutcome>;
}

/** Dispatch is stateless. Clients can skip initialize here. */
export async function dispatchRpc(incoming: unknown, surface: RpcSurface): Promise<object | null> {
  // MCP rejects batches. Treating one as a notification would leave the client waiting forever.
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return rpcFailure(null, INVALID_REQUEST, 'A request must be a JSON object');
  }
  const message = incoming as { id?: unknown; method?: unknown; params?: unknown };
  // JSON-RPC 2.0 allows string, number or null ids. Report invalid ids on id null.
  if (message.id !== undefined && message.id !== null && typeof message.id !== 'string' && typeof message.id !== 'number') {
    return rpcFailure(null, INVALID_REQUEST, 'A request must be a JSON object');
  }
  const id = (message.id ?? null) as RpcId;
  const isNotification = message.id === undefined;
  const method = typeof message.method === 'string' ? message.method : '';
  const params = (message.params ?? {}) as Record<string, unknown>;
  // Never answer a notification or run a tool for it. The result would have nowhere to go.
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
      // List wire fields explicitly to keep internal tool settings private.
      // Copy title into annotations because Anthropic's directory reads ToolAnnotations.title.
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
