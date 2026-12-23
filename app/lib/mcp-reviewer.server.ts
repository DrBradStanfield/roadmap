// The server holds a provider credential only for an invented reviewer account.
// Never log the username, password or token.
import crypto from 'node:crypto';
import { KNOWN_CLIENTS } from './mcp-clients.server';
import type { McpProvider } from './mcp-providers.server';
import { createQuotaCounter } from './rate-limiter';
import type { IpKey } from './ip-key.server';

// Only exact pinned clients may see the form. Never a lookalike or a DCR client.
const REVIEWED = new Set(['claude', 'claude_code']);

// A typo must fail closed for every client.
function reviewPending(): boolean {
  const words = (process.env.MCP_REVIEWER_VENDORS ?? '').split(',').map((word) => word.trim());
  return words.every((word) => word === 'anthropic');
}

export function reviewerClient(clientId: string) {
  const client = KNOWN_CLIENTS.get(clientId);
  return client && REVIEWED.has(client.label) && reviewPending() ? client : undefined;
}

// Only count failures per IP per machine. This limits noise.
// Security relies on a random password of about 130 bits.
export const reviewerFailures = createQuotaCounter<IpKey>(20, 15 * 60_000, 10 * 60_000, { name: 'mcp reviewer failures' });

const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest();

export function normaliseUsername(text: string): string {
  return text.trim().toLowerCase();
}

// Grouping spaces and dashes let reviewers type in a no-paste browser.
export function normalisePassword(text: string): string {
  return text.toLowerCase().replace(/[\s-]+/g, '');
}

// MCP_REVIEWER_PASSWORD_SHA256 holds the digest of the normalised password.
export function passwordDigest(password: string): Buffer {
  return sha256(normalisePassword(password));
}

// A malformed password hash must disable sign-in before timingSafeEqual can throw.
export function reviewerConfigured(): boolean {
  const { MCP_REVIEWER_USERNAME: user, MCP_REVIEWER_PASSWORD_SHA256: hash, MCP_REVIEWER_DROPBOX_RT: rt } = process.env;
  return Boolean(user && rt && !user.includes('@') && hash && /^[0-9a-f]{64}$/.test(hash));
}

// Use the same check for the consent page and the POST.
export function reviewerOffered(clientId: string, provider: McpProvider): boolean {
  return reviewerClient(clientId) !== undefined && provider === 'dropbox' && reviewerConfigured();
}

// Grants carry the generation instead of the token. Changing the password
// or token ends every reviewer session on its next request.
export function reviewerGeneration(): string | null {
  if (!reviewerConfigured()) return null;
  return sha256(`${process.env.MCP_REVIEWER_PASSWORD_SHA256}${process.env.MCP_REVIEWER_DROPBOX_RT}`).toString('hex').slice(0, 16);
}

// Read only where a provider refresh needs it.
export function reviewerRefreshToken(): string {
  return process.env.MCP_REVIEWER_DROPBOX_RT ?? '';
}

// Call only when reviewerConfigured(). Always compare both 32-byte digests
// so a wrong username and a wrong password take the same path.
export function reviewerLoginMatches(username: string, password: string): boolean {
  const userOk = crypto.timingSafeEqual(sha256(normaliseUsername(process.env.MCP_REVIEWER_USERNAME ?? '')), sha256(normaliseUsername(username)));
  const passwordOk = crypto.timingSafeEqual(Buffer.from(process.env.MCP_REVIEWER_PASSWORD_SHA256 ?? '', 'hex'), passwordDigest(password));
  return userOk && passwordOk;
}
