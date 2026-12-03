/**
 * The tool surface an MCP client sees: `MCP_TOOLS` and `MCP_PROMPTS`, the
 * published text. Split out of `mcp-tools.ts`, which re-exports it (issue #429).
 */
import type { McpToolDefinition } from './mcp-tool-definition';
import { READ_TOOLS } from './mcp-tool-catalogue-reads';
import { WRITE_TOOLS } from './mcp-tool-catalogue-writes';
import { IMPORT_TOOLS } from './mcp-tool-catalogue-imports';

export { KEY_ORDER_EXCEPTIONS } from './mcp-tool-definition';

/**
 * The nine tools, as an MCP client lists them. Annotations are HINTS — the
 * spec says a client must not trust them and "always allow" is one click — so
 * they describe the tool honestly rather than standing in for a check: the two
 * reads never write, the two adds only append, and `correct_value` is marked
 * destructive because the row it supersedes is `entered-in-error` for good.
 */
export const MCP_TOOLS: McpToolDefinition[] = [...READ_TOOLS, ...WRITE_TOOLS, ...IMPORT_TOOLS];

/**
 * The four starting points a client offers by name (MCP `prompts`). Claude
 * shows a connector's prompts in its own menu, so these are for the person who
 * has connected the record and does not know what to type. Static text: a
 * prompt names a tool, it never carries a value.
 */
export interface McpPrompt {
  name: string;
  title: string;
  /** The words the client puts in the user's message when they pick it. */
  text: string;
}

export const MCP_PROMPTS: McpPrompt[] = [
  {
    name: 'summarise_my_plan',
    title: 'Summarise my plan',
    text: 'Call get_plan, then summarise my plan in plain words — keep its hedged wording and citations — and '
      + 'tell me which inputs it lists as missing.',
  },
  {
    name: 'add_todays_results',
    title: 'Add today’s results',
    text: 'I have blood test results to add. Ask me for the date they were taken and each test with its value and '
      + 'unit, then read my record and add them.',
  },
  {
    name: 'whats_missing',
    title: 'What is missing?',
    text: 'Call get_plan and tell me which inputs my record is missing that would change the plan, and how I could '
      + 'get each one.',
  },
  {
    name: 'import_my_lab_files',
    title: 'Import my lab files',
    text: 'If I have dropped a lab file into this chat, read it and call file_results with every value it prints; otherwise call '
      + 'import_documents to read the lab files in my connected Dropbox folder. Show me every value found against what my record '
      + 'already holds, and file only what I confirm.',
  },
];
