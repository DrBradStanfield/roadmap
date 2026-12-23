#!/usr/bin/env tsx
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { requireMergedCode } from './write-gate.mjs';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { DROPBOX_TOKEN_URL, dropboxRead } from '../packages/health-core/src/dropbox-rest';
import { DROPBOX_SCOPE } from '../app/lib/mcp-providers.server';
import { normalisePassword, passwordDigest } from '../app/lib/mcp-reviewer.server';

const FLY_APP = 'health-tool-edu';
export const PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // gitleaks:allow, not a secret: public password alphabet
export const PASSWORD_LENGTH = 26;
const DEFAULT_USERNAME = 'openaireviewer';
const SYNTHETIC_PROFILE = { birthYear: 1979, heightCm: 178, sex: 'male' };
const DROPBOX_REVOKE_URL = 'https://api.dropboxapi.com/2/auth/token/revoke';
const DROPBOX_ACCOUNT_URL = 'https://api.dropboxapi.com/2/users/get_current_account';
// Dropbox requires user-linked apps to register account_info.read.
// Request it explicitly here to verify the reviewer's email.
const ACCOUNT_SCOPE = 'account_info.read';
const SCOPE_MESSAGE = `Dropbox refused the ${ACCOUNT_SCOPE} scope. In the Dropbox App Console, Permissions tab, make sure ${ACCOUNT_SCOPE} is ticked, then run --mint again.`;

type Stage = (lines: string) => Promise<void>;

// Keep 32 symbols so the low five bits select uniformly.
export function generatePassword(randomBytes: (size: number) => Buffer = crypto.randomBytes): string {
  return [...randomBytes(PASSWORD_LENGTH)].map((byte) => PASSWORD_ALPHABET[byte & 31]).join('');
}

export function isPassword(normalised: string): boolean {
  return normalised.length === PASSWORD_LENGTH && [...normalised].every((c) => PASSWORD_ALPHABET.includes(c));
}

export function groupPassword(password: string): string {
  return (password.match(/.{1,4}/g) ?? []).join(' ');
}

export function passwordHash(password: string): string {
  return passwordDigest(password).toString('hex');
}

// flyctl secrets import expects one NAME=VALUE per line.
export function secretLines(secrets: Record<string, string>): string {
  return Object.entries(secrets)
    .map(([name, value]) => {
      if (!/^[A-Z][A-Z0-9_]*$/.test(name) || typeof value !== 'string' || value === '' || /[\r\n]/.test(value)) {
        throw new Error(`refusing to stage ${name}: not a single-line value`);
      }
      return `${name}=${value}\n`;
    })
    .join('');
}

export function authorizeUrl(appKey: string): string {
  const url = new URL('https://www.dropbox.com/oauth2/authorize');
  url.searchParams.set('client_id', appKey);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('token_access_type', 'offline');
  url.searchParams.set('scope', `${DROPBOX_SCOPE} ${ACCOUNT_SCOPE}`);
  return url.toString();
}

// Never write the record body anywhere. Require every synthetic profile field to match.
export function isSyntheticRecord(body: unknown): boolean {
  const profile = ((body as { profile?: Record<string, unknown> } | null)?.profile ?? {}) as Record<string, unknown>;
  return Object.entries(SYNTHETIC_PROFILE).every(([key, value]) => profile[key] === value);
}

export type Gate = 'code' | 'lookup' | 'email' | 'unverified' | 'account-id' | 'record' | 'scope';
export type MintOutcome =
  | { result: 'match'; accountId: string }
  // On mismatch, an absent revoked flag means no revocation was attempted.
  | { result: 'mismatch'; gate: Gate; revoked?: boolean }
  | { result: 'staging failed'; revoked: boolean };

// Re-minting must leave the reviewer password alone.
export async function mint(options: { email: string; expect?: string; appKey: string; code: string; appSecret: string; stage: Stage }): Promise<MintOutcome> {
  const { email, expect, appKey, code, appSecret, stage } = options;
  const res = await fetch(DROPBOX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: appKey, client_secret: appSecret }),
  });
  const token = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; account_id?: string; error?: string } | null;
  if (!res.ok) return { result: 'mismatch', gate: token?.error === 'invalid_scope' ? 'scope' : 'code' };
  if (!token?.refresh_token || !token.access_token) return { result: 'mismatch', gate: 'code' };
  const auth = { Authorization: `Bearer ${token.access_token}` };

  // Dropbox's get_current_account takes no arguments. Send JSON null.
  const accountRes = await fetch(DROPBOX_ACCOUNT_URL, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: 'null' }).catch(() => null);
  const account = (await accountRes?.json().catch(() => null)) as { email?: unknown; email_verified?: unknown; error?: { '.tag'?: string } } | null;
  const wanted = email.trim().toLowerCase();
  // Match the whole address. The base address belongs to the scratch account.
  const gate: Gate | null = account?.error?.['.tag'] === 'missing_scope' ? 'scope'
    : !accountRes?.ok || !account ? 'lookup'
    : wanted === '' || typeof account.email !== 'string' || account.email.trim().toLowerCase() !== wanted ? 'email'
    : account.email_verified !== true ? 'unverified'
    : !token.account_id || (expect !== undefined && token.account_id !== expect) ? 'account-id'
    // Read the record only after verifying the email and checking the account ID.
    : !isSyntheticRecord(await dropboxRead(token.access_token, ROADMAP_FILE_NAME).then(({ body }) => body, () => null)) ? 'record'
    : null;
  // Revoke only this refresh token and its access tokens. Leave other connections intact.
  const revoke = async () => (await fetch(DROPBOX_REVOKE_URL, { method: 'POST', headers: auth }).catch(() => null))?.ok === true;
  if (gate || !token.account_id) return { result: 'mismatch', gate: gate ?? 'account-id', revoked: await revoke() };
  // An unstaged token is still live. Revoke it if staging fails.
  const staged = await stage(secretLines({ MCP_REVIEWER_DROPBOX_RT: token.refresh_token })).then(() => true, () => false);
  if (!staged) return { result: 'staging failed', revoked: await revoke() };
  return { result: 'match', accountId: token.account_id };
}

export function outcomeLines(outcome: MintOutcome): string[] {
  if (outcome.result === 'match') {
    return ['match', `account_id ${outcome.accountId}: save it in your credentials file and pass --expect ${outcome.accountId} next time.`];
  }
  const revoked = outcome.revoked === undefined ? [] : [outcome.revoked ? 'revoked' : 'REVOKE FAILED: remove the app at dropbox.com/account/connected_apps'];
  if (outcome.result === 'staging failed') {
    return ['staging failed', ...revoked, `Clean up: flyctl secrets unset -a ${FLY_APP} MCP_REVIEWER_DROPBOX_RT --stage`];
  }
  return [`mismatch: ${outcome.gate}`, ...(outcome.gate === 'scope' ? [SCOPE_MESSAGE] : []), ...revoked];
}

export function reviewerAddressProblem(email: string): string | null {
  return /^[^@+\s]+\+[^@\s]+@[^@\s]+$/.test(email.trim()) ? null
    : 'The reviewer account is a plus-address of the mailbox (name+tag@domain); the base address is the scratch account. Type the reviewer\'s plus-address.';
}

// An empty normalised password generates a new one.
// A new password ends every reviewer session.
export async function password(options: { username: string; existing: string; stage: Stage; show: (grouped: string) => void }): Promise<void> {
  const { username, existing, stage, show } = options;
  if (!/^[a-z0-9]+$/.test(username)) throw new Error('the username must be one plain lowercase word');
  let chosen = normalisePassword(existing);
  if (chosen === '') {
    chosen = generatePassword();
    show(groupPassword(chosen));
  } else if (!isPassword(chosen)) {
    throw new Error(`that is not a reviewer password: ${PASSWORD_LENGTH} characters from the reviewer alphabet`);
  }
  await stage(secretLines({ MCP_REVIEWER_USERNAME: username, MCP_REVIEWER_PASSWORD_SHA256: passwordHash(chosen) }));
}

// Stage secrets via stdin. Never write staged values to disk, process arguments or output.
function stageWithFlyctl(lines: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('flyctl', ['secrets', 'import', '--stage', '-a', FLY_APP], { stdio: ['pipe', 'inherit', 'inherit'] });
    child.on('error', reject);
    child.on('close', (status) => (status === 0 ? resolve() : reject(new Error(`flyctl exited ${status}`))));
    child.stdin.end(lines);
  });
}

function prompt(question: string, { hidden = false } = {}): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // readline clears the current line when drawing its empty prompt.
      process.stdout.write(`${question}\n`);
      // A hidden prompt must never print what is typed.
      (rl as unknown as { _writeToOutput: () => void })._writeToOutput = () => {};
    }
    rl.question(hidden ? '' : question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

export function flag(args: string[], name: string): string | undefined {
  if (args.some((arg) => arg.startsWith(`${name}=`))) throw new Error(`write ${name} <value>, with a space, not ${name}=<value>`);
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}

async function main(args: string[]): Promise<number> {
  if (args.includes('--password')) {
    const existing = await prompt('Password already in the review form, to keep it (Enter for a new one): ', { hidden: true });
    await password({
      username: flag(args, '--username') ?? DEFAULT_USERNAME,
      existing,
      stage: stageWithFlyctl,
      show: (grouped) => console.log(`\nThe reviewer password, shown once. Copy it to your credentials file and the review form:\n\n  ${grouped}\n`),
    });
    console.log(`Staged MCP_REVIEWER_USERNAME and MCP_REVIEWER_PASSWORD_SHA256 on ${FLY_APP}. They take effect on the next deploy.`);
    return 0;
  }
  if (args.includes('--mint')) {
    const expect = flag(args, '--expect');
    const appKey = flag(args, '--app-key') || process.env.DROPBOX_APP_KEY || (await prompt('Dropbox app key (App Console): '));
    const email = await prompt("The reviewer account's email address (type it, do not autofill): ");
    const problem = reviewerAddressProblem(email);
    if (problem) throw new Error(problem);
    console.log(`\nOpen this in a PRIVATE window, sign in as the reviewer, and press Allow:\n\n  ${authorizeUrl(appKey)}\n`);
    console.log(`If Dropbox shows a scope error instead (invalid_scope): ${SCOPE_MESSAGE}\n`);
    const code = await prompt('Code Dropbox shows: ', { hidden: true });
    const appSecret = await prompt('Dropbox app secret (App Console): ', { hidden: true });
    const outcome = await mint({ email, expect, appKey, code, appSecret, stage: stageWithFlyctl });
    // Never the account's email or name: on a mismatch they belong to someone else.
    for (const line of outcomeLines(outcome)) console.log(line);
    return outcome.result === 'match' ? 0 : 1;
  }
  console.error('Usage: npx tsx tools/mcp-reviewer-token.ts --password [--username <word>] | --mint [--expect <account_id>] [--app-key <key>]');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  requireMergedCode('mcp-reviewer-token'); // it stages live Fly secrets
  main(process.argv.slice(2)).then(
    (status) => process.exit(status),
    (error: Error) => {
      // Never include secret values in error messages.
      console.error(error.message);
      process.exit(1);
    },
  );
}
