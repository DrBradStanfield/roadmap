import type { McpToolDefinition } from './mcp-tool-definition';
import { READ_TOOLS } from './mcp-tool-catalogue-reads';
import { WRITE_TOOLS } from './mcp-tool-catalogue-writes';
import { IMPORT_TOOLS } from './mcp-tool-catalogue-imports';

export { KEY_ORDER_EXCEPTIONS } from './mcp-tool-definition';

// MCP annotations are hints. Clients must never trust them as checks.
// A correction permanently marks the superseded row entered-in-error.
export const MCP_TOOLS: McpToolDefinition[] = [...READ_TOOLS, ...WRITE_TOOLS, ...IMPORT_TOOLS];

export interface McpPrompt {
  name: string;
  title: string;
  /** Static user message. A prompt names a tool but never carries a record value. */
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
