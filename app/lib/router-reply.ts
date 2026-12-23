// Keep pure and free of Sentry and Remix imports so tools/test-chatbot-matching.ts can run this.
import { extractJsonObject } from '../../packages/health-core/src/lab-extraction';
import { modelParams, type Effort } from '../../packages/health-core/src/models';

// The schema cannot enforce a count limit or handle pattern. Keep the request format byte-stable.
const ROUTER_REPLY_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: { handles: { type: 'array', items: { type: 'string' } } },
    required: ['handles'],
    additionalProperties: false,
  },
} as const;

export function routerParams(model: string, thinking: 'off' | Effort = 'off'): Record<string, unknown> {
  const params = modelParams(model, 200, thinking);
  return { ...params, output_config: { ...(params.output_config as object | undefined), format: ROUTER_REPLY_FORMAT } };
}

// The model may correct itself with a second JSON object. Use the last one with a handles list.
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
      } catch { }
    }
    throw err;
  }
}
