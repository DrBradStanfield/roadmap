#!/usr/bin/env tsx
// stdout carries JSON-RPC only. Human-readable output goes to stderr.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FileAdapter } from '../packages/health-core/src/file-adapter';
import { runToolOverSync, type ToolAnswer } from '../packages/health-core/src/mcp-tools';
import { type ImportCommit, DOCUMENT_TEXT_NOTE, OPEN_SOURCE_NOTE, SI_NOTE, RECEIPT_LIFETIME_SECONDS } from '../packages/health-core/src/mcp-tool-contract';
import { type ImportPayload, type ImportSurface } from '../packages/health-core/src/mcp-import';
import { MCP_TOOLS } from '../packages/health-core/src/mcp-tool-catalogue';
import { dispatchRpc, INVALID_REQUEST, PARSE_ERROR, PROTOCOL_VERSION, rpcFailure, SERVER_INFO, type RpcToolOutcome } from '../packages/health-core/src/mcp-rpc';
import { recordSync } from '../packages/health-core/src/roadmap-doc';
import { REPO_PUBLIC } from '../packages/health-core/src/plan';
import { describeStorageFailure, isStorageFailure } from '../packages/health-core/src/sync-manager';

const INSTRUCTIONS =
  'These tools read and write ONE local health record file — the user’s own. Read before you write: values are ' +
  'slotted one per metric per day, and a day that already holds a value is corrected, never added to twice. ' +
  'No value is ever deleted; a superseded or removed row stays as "entered-in-error"; do not add a removed one back unless asked. The plan from get_plan is educational, ' +
  'not medical advice, and its hedged wording and citations are calibrated — pass them on as written. ' +
  (REPO_PUBLIC
    ? 'If a tool refuses something the user reasonably expected, the record cannot hold what they want to track, or a ' +
      'result looks wrong, offer report_feedback: it prepares a GitHub issue link, carrying no health values, that the ' +
      'user reviews and submits themselves. '
    : '') +
  'import_documents is listed but refuses here: this server has no model and ' +
  'no network; folder files go through the website’s upload or the hosted connector. A file the user gives YOU is ' +
  'file_results: read it, send every value it prints, show the candidates, and commit only what the user confirms.' +
  DOCUMENT_TEXT_NOTE + SI_NOTE + OPEN_SOURCE_NOTE;

export const HELP = `mcp-server — your health record as an MCP server, over stdio.

  npx tsx tools/mcp-server.ts --file <path to health-roadmap.json>

Tools: ${MCP_TOOLS.map((t) => t.name).join(', ')}.

In Claude Desktop, add this to claude_desktop_config.json:

  {
    "mcpServers": {
      "health-roadmap": {
        "command": "npx",
        "args": ["tsx", "<repo>/tools/mcp-server.ts", "--file", "<path to health-roadmap.json>"]
      }
    }
  }

The file is read fresh on every call, backed up before every write, and
replaced atomically — the same read-merge-write path the hosted server uses
over a cloud folder. No network, no model, no telemetry — so import_documents
refuses here; use the website's upload or the hosted connector for folder
files. file_results works: the assistant reads a file you give it and this
server checks and files the values you confirm (the pending candidates live
in this process's memory between the two calls; a restart loses them).
`;

// One user per process. Pending imports must survive across calls but are lost on restart.
const pending = new Map<string, { payload: ImportPayload; expiresAt: number; timer: NodeJS.Timeout }>();

function forget(id: string): void {
  clearTimeout(pending.get(id)?.timer);
  pending.delete(id);
}

const receipts: ImportSurface = {
  budgetMs: 30_000,
  async stash(payload) {
    const expiresAt = Date.parse(payload.createdAt) + RECEIPT_LIFETIME_SECONDS * 1000;
    const timer = setTimeout(forget, expiresAt - Date.now(), payload.id).unref();
    pending.set(payload.id, { payload, expiresAt, timer });
    return { receipt: payload.id, expiresAt: new Date(expiresAt).toISOString() };
  },
  async open(commit: ImportCommit, _file, now) {
    const entry = pending.get(commit.receipt);
    if (!entry || entry.expiresAt <= Date.parse(now)) {
      if (entry) forget(commit.receipt);
      return { refusal: 'That receipt is not one this server is holding, or it has expired (the server keeps a pending import in memory for an hour, and loses it on restart). Nothing was written. Extract again and show the user the fresh candidates.' };
    }
    return entry.payload;
  },
  async discard(payload) {
    forget(payload.id);
  },
};

async function callAgainstFile(path: string, name: string, args: unknown): Promise<ToolAnswer> {
  const now = new Date().toISOString();
  const adapter = new FileAdapter(path);
  return runToolOverSync(recordSync(adapter, 'mcp-stdio', now), name, args, now, {
    savedNote: (warning) => [adapter.lastBackup ? `Saved (backup: ${adapter.lastBackup}).` : 'Saved. No backup kept (erase).', warning].filter(Boolean).join(' '),
    importer: receipts,
  });
}

async function stdioTool(path: string, name: string, args: unknown): Promise<RpcToolOutcome> {
  try {
    return { answer: await callAgainstFile(path, name, args) };
  } catch (error) {
    if (isStorageFailure(error)) {
      // An absolute path can expose the user's home folder.
      const told = describeStorageFailure(error, 'The local record');
      return { answer: { text: `${told.message}. ${told.hint}`, isError: true } };
    }
    return { errorMessage: error instanceof Error ? error.message : String(error) };
  }
}

export function handle(incoming: unknown, path: string): Promise<object | null> {
  return dispatchRpc(incoming, {
    protocolVersion: () => PROTOCOL_VERSION,
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS,
    callTool: (name, args) => stdioTool(path, name, args),
  });
}

interface Output {
  write(chunk: string): unknown;
}

// A client that never sends a newline could exhaust memory.
export const MAX_LINE_BYTES = 8 * 1024 * 1024;

// Racing two calls on one file costs a retry and a backup rotation.
export async function serve(input: NodeJS.ReadableStream, output: Output, path: string): Promise<void> {
  const refuseLine = () => output.write(`${JSON.stringify(rpcFailure(null, INVALID_REQUEST, 'That line is too long to read'))}\n`);
  let buffer = '';
  let overlong = false;
  input.setEncoding('utf8');
  for await (const chunk of input as AsyncIterable<string>) {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    // Everything up to the next newline still belongs to the refused line.
    if (overlong) {
      if (lines.length === 0) {
        buffer = '';
        continue;
      }
      overlong = false;
      lines.shift();
    }
    for (const raw of lines) {
      if (Buffer.byteLength(raw) > MAX_LINE_BYTES) {
        refuseLine();
        continue;
      }
      const line = raw.trim();
      if (!line) continue;
      let response: object | null;
      try {
        response = await handle(JSON.parse(line), path);
      } catch (error) {
        response = error instanceof SyntaxError
          ? rpcFailure(null, PARSE_ERROR, 'Not valid JSON')
          : rpcFailure(null, INVALID_REQUEST, error instanceof Error ? error.message : String(error));
      }
      if (response) output.write(`${JSON.stringify(response)}\n`);
    }
    if (Buffer.byteLength(buffer) > MAX_LINE_BYTES) {
      refuseLine();
      buffer = '';
      overlong = true;
    }
  }
}

export function main(argv: string[]): number {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stderr.write(HELP);
    return 0;
  }
  const at = argv.indexOf('--file');
  const path = at >= 0 ? argv[at + 1] : undefined;
  if (!path || path.startsWith('--')) {
    process.stderr.write('mcp-server: --file <path to health-roadmap.json> is required\n');
    return 1;
  }
  // The client closing the pipe is a normal end of session, not a crash.
  process.stdout.on('error', () => process.exit(0));
  void serve(process.stdin, process.stdout, path);
  return 0;
}

// Node can leave symlinks in argv[1] while import.meta.url uses the real path.
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  const code = main(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}
