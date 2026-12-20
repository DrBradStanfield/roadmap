/**
 * The shape of one published MCP tool and the generator that publishes its
 * inputSchema from zod. Split out of `mcp-tool-catalogue.ts`, which lists the tools.
 */
import type { ImportTool } from './mcp-import';
import * as z from './zod-classic';

// ---------------------------------------------------------------------------
// The tool surface an MCP client sees
// ---------------------------------------------------------------------------

/** A JSON Schema object, the shape `tools/list` must publish. */
export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: false;
}

/**
 * What one call costs the hosted server's hourly write allowance. Stated per
 * tool, never derived from `annotations`: those are HINTS a client may not
 * trust and are tuned for approval prompts, so a kinder prompt must not be
 * able to loosen a security budget (audit C4).
 */
export type ToolCost = 'none' | 'add' | 'correct';

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  cost: ToolCost;
  /**
   * `record-free`: the loop opens nothing to run it (`report_feedback`).
   * Declared, like `cost`, so the loop compares no names.
   */
  run?: 'record-free';
  /**
   * Runs through the import surface the caller hands in
   * (`RunToolOptions.importer`), reading its request this way; without a
   * surface it falls through to `callTool`, which refuses in words.
   */
  imports?: ImportTool;
  /**
   * Permanent on the hosted server, so it takes two calls there (US-36 AC9):
   * a proposal, then the same call with `confirm`. Set by `twoPhase` below,
   * which also publishes `confirm` and the proposal fields.
   */
  twoPhase?: true;
  /** The receipt's identity for its arguments; absent, the arguments themselves. `report_feedback` hashes its prepared text, its title as filed when the server files. */
  canonicalArgs?(args: Record<string, unknown>, canFile?: boolean): unknown;
  /**
   * A read that visits the folder (US-37): on Dropbox its answer lists files
   * not in the record. A function narrows it by arguments — a filtered
   * `read_record` is a lookup, not a visit. Set by `nudged` below.
   */
  nudge?: true | ((args: Record<string, unknown>) => boolean);
  inputSchema: ToolInputSchema;
  /**
   * The shape of the structured result. Declaring it obliges every OK result to
   * carry `structuredContent` that fits (spec §Output Schema); a refusal is an
   * error result and carries none.
   */
  outputSchema: Omit<ToolInputSchema, 'additionalProperties'> & { additionalProperties?: false };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  /**
   * ChatGPT reads these two to say what the call is doing instead of showing a
   * raw tool name. Ignored by every other client, and ≤64 characters each.
   */
  _meta: {
    'openai/toolInvocation/invoking': string;
    'openai/toolInvocation/invoked': string;
  };
}

/**
 * The order every published schema node's keys take. Clients read tools/list byte for byte
 * (mcp-tools-list.golden.json, US-32 AC51a), and zod emits its own order; keys not named here follow, as emitted.
 */
const KEY_ORDER = ['type', 'enum', 'minItems', 'maxItems', 'items', 'pattern', 'maxLength', 'description', 'properties', 'required', 'additionalProperties'];

/**
 * Nodes published in an order of their own, by path. The hand-written schemas disagreed: this array put
 * `description` before `items`, the other two after. Kept so tools/list stays byte-identical while its pins
 * are a tripwire (mcp-freeze.test.ts); lead A3-4c drops it the next time those pins are re-taken.
 */
export const KEY_ORDER_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  'file_results.properties.values': ['type', 'maxItems', 'description', 'items'],
};

/** One zod-emitted JSON Schema node at `path`, in the shape tools/list has always published. */
function publishedNode(node: Record<string, unknown>, path: string): Record<string, unknown> {
  let out: Record<string, unknown> = { ...node };
  delete out.$schema;
  // `x.nullable()` comes out as `anyOf: [x, {type: 'null'}]`; tools/list says `type: [x, 'null']`.
  const anyOf = out.anyOf as Array<Record<string, unknown>> | undefined;
  if (anyOf?.length === 2 && anyOf[1].type === 'null' && Object.keys(anyOf[1]).length === 1) {
    const { anyOf: _, ...rest } = out;
    const inner = anyOf[0];
    out = { ...inner, ...rest, type: [inner.type, 'null'], ...(inner.enum ? { enum: [...(inner.enum as unknown[]), null] } : {}) };
  }
  // Two bounds zod enforces that tools/list has never published, left out to keep the list inside ChatGPT's
  // budget (US-36 AC11): `.int()`'s safe-integer range, and `.min(1)` on a string. Zod still refuses both.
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

/** Tool `name`'s `inputSchema`, generated from the zod schema that validates its arguments: one source (US-32 AC51b). */
export function inputSchemaOf(name: string, schema: z.ZodObject): ToolInputSchema {
  return publishedNode(z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>, name) as unknown as ToolInputSchema;
}

/** The two ChatGPT strings, in one line per tool instead of four. */
export function invocation(invoking: string, invoked: string): McpToolDefinition['_meta'] {
  return { 'openai/toolInvocation/invoking': invoking, 'openai/toolInvocation/invoked': invoked };
}

export const DAY_SCHEMA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
