import type { ImportTool } from './mcp-import';
import * as z from './zod-classic';

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: false;
}

/**
 * Never derive the hosted hourly write cost from annotations.
 * Approval hints must not loosen the security budget.
 */
export type ToolCost = 'none' | 'add' | 'correct';

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  cost: ToolCost;
  /** 'record-free' means the tool runs without opening the record. */
  run?: 'record-free';
  imports?: ImportTool;
  /** Permanent hosted write. Propose first, then repeat with confirmation and approval. */
  twoPhase?: true;
  /** Receipt identity defaults to the raw arguments. */
  canonicalArgs?(args: Record<string, unknown>, canFile?: boolean): unknown;
  /** When true (or predicate returns true), Dropbox reads also list unimported folder files. */
  nudge?: true | ((args: Record<string, unknown>) => boolean);
  inputSchema: ToolInputSchema;
  /** MCP requires matching structuredContent on success. Refusals carry none. */
  outputSchema: Omit<ToolInputSchema, 'additionalProperties'> & { additionalProperties?: false };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  /** ChatGPT limits each invocation message to 64 characters. */
  _meta: {
    'openai/toolInvocation/invoking': string;
    'openai/toolInvocation/invoked': string;
  };
}

// Clients read tools/list byte for byte. Zod emits its own key order.
const KEY_ORDER = ['type', 'enum', 'minItems', 'maxItems', 'items', 'pattern', 'maxLength', 'description', 'properties', 'required', 'additionalProperties'];

export const KEY_ORDER_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  'file_results.properties.values': ['type', 'maxItems', 'description', 'items'],
};

function publishedNode(node: Record<string, unknown>, path: string): Record<string, unknown> {
  let out: Record<string, unknown> = { ...node };
  delete out.$schema;
  const anyOf = out.anyOf as Array<Record<string, unknown>> | undefined;
  if (anyOf?.length === 2 && anyOf[0] && anyOf[1]?.type === 'null' && Object.keys(anyOf[1]).length === 1) {
    const { anyOf: _, ...rest } = out;
    const inner = anyOf[0];
    out = { ...inner, ...rest, type: [inner.type, 'null'], ...(inner.enum ? { enum: [...(inner.enum as unknown[]), null] } : {}) };
  }
  // Omit these bounds to fit ChatGPT’s size budget. Zod still enforces them.
  if (out.type === 'integer' || (Array.isArray(out.type) && out.type[0] === 'integer')) {
    if (out.minimum === Number.MIN_SAFE_INTEGER) delete out.minimum;
    if (out.maximum === Number.MAX_SAFE_INTEGER) delete out.maximum;
  }
  if (out.minLength === 1) delete out.minLength;
  if (out.items) out.items = publishedNode(out.items as Record<string, unknown>, `${path}.items`);
  if (out.properties) {
    out.properties = Object.fromEntries(Object.entries(out.properties as Record<string, Record<string, unknown>>)
      .map(([key, child]) => [key, publishedNode(child, `${path}.properties.${key}`)]));
  }
  const order = KEY_ORDER_EXCEPTIONS[path] ?? KEY_ORDER;
  const keys = Object.keys(out);
  const ordered = [...order.filter((key) => key in out), ...keys.filter((key) => !order.includes(key))];
  return Object.fromEntries(ordered.map((key) => [key, out[key]]));
}

export function inputSchemaOf(name: string, schema: z.ZodObject): ToolInputSchema {
  return publishedNode(z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>, name) as unknown as ToolInputSchema;
}

export function invocation(invoking: string, invoked: string): McpToolDefinition['_meta'] {
  return { 'openai/toolInvocation/invoking': invoking, 'openai/toolInvocation/invoked': invoked };
}

export const DAY_SCHEMA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
