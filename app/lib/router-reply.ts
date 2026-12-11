/**
 * Parse the router model's reply (US-15 AC28). Pure, Sentry-free and free of
 * the Remix import chain, so the router harness (tools/test-chatbot-matching.ts)
 * runs this same code.
 *
 * The reply is parsed from its first `{` to its last `}`, as before. When that
 * fails, the model may have corrected itself: on 2026-10-07 the router sent
 * JSON, then "Wait — correction", then a second object, and the turn got no
 * handles. So the reply is scanned for its top-level `{…}` objects, braces
 * inside JSON strings not counted, and the last one that parses AND holds a
 * `handles` list wins (a trailing note or example object never overrides it). If none
 * parses, the first error is thrown, so router_error is unchanged.
 */
import { extractJsonObject } from '../../packages/health-core/src/lab-extraction';
import { modelParams, type Effort } from '../../packages/health-core/src/models';

/**
 * The router reply's shape, sent as a structured-output schema (US-15 AC102,
 * issue 2600): the model can only write this object, so it can no longer spend
 * its token cap on prose before the JSON. A count limit and a handle pattern are
 * not schema features here; sanitizeRawHandles and RouterOutput still apply them.
 * One constant: the format is part of the request, so it stays byte-stable.
 */
const ROUTER_REPLY_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: { handles: { type: 'array', items: { type: 'string' } } },
    required: ['handles'],
    additionalProperties: false,
  },
} as const;

/** The router request's model fields (cap 200, modelParams' shape) with the reply format; production and the harness both send it. */
export function routerParams(model: string, thinking: 'off' | Effort = 'off'): Record<string, unknown> {
  const params = modelParams(model, 200, thinking);
  return { ...params, output_config: { ...(params.output_config as object | undefined), format: ROUTER_REPLY_FORMAT } };
}

export function parseRouterReply(text: string): unknown {
  try {
    return JSON.parse(extractJsonObject(text));
  } catch (err) {
    const objects: string[] = [];
    let depth = 0, start = 0, inString = false, escaped = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inString = false;
      } else if (c === '"' && depth > 0) inString = true;
      else if (c === '{' && depth++ === 0) start = i;
      else if (c === '}' && depth > 0 && --depth === 0) objects.push(text.slice(start, i + 1));
    }
    for (const candidate of objects.reverse()) {
      try {
        const parsed = JSON.parse(candidate) as { handles?: unknown } | null;
        if (Array.isArray(parsed?.handles)) return parsed;
      } catch { /* try the one before */ }
    }
    throw err;
  }
}
