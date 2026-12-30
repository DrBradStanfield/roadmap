/** Return only outcomes and buckets. Never return account IDs, emails, file IDs or response text. */
import * as z from './zod';

/** WebDAV is omitted because it has no account id to read. */
export const IDENTITY_PROVIDERS = ['google-drive', 'dropbox', 'github'] as const;
export type IdentityProvider = (typeof IDENTITY_PROVIDERS)[number];
/** `pat` is a pasted GitHub token. `access_only` came without a refresh token. */
export const IDENTITY_GRANTS = ['refreshable', 'access_only', 'pat'] as const;
export type IdentityGrant = (typeof IDENTITY_GRANTS)[number];
/** A Dropbox sign-in here always carries a refresh token. */
export const IDENTITY_GRANTS_BY_PROVIDER: Record<IdentityProvider, readonly IdentityGrant[]> = {
  'google-drive': ['refreshable', 'access_only'],
  dropbox: ['refreshable'],
  github: ['pat'],
};
/** `skipped`: no unexpired token was in hand, so no request was made. */
export const IDENTITY_OUTCOMES = ['ok', 'missing', 'refused', 'unreachable', 'malformed', 'skipped'] as const;
export type IdentityOutcome = (typeof IDENTITY_OUTCOMES)[number];
export const COPY_BUCKETS = ['0', '1', '2+'] as const;
export type CopyBucket = (typeof COPY_BUCKETS)[number];
/** `incomplete`: Drive returned a partial list or an unparseable body. */
export const COPIES_OUTCOMES = ['ok', 'refused', 'unreachable', 'incomplete'] as const;
export type CopiesOutcome = (typeof COPIES_OUTCOMES)[number];

/** Whether the Dropbox token reply at sign-in carried an account_id. */
export const TOKEN_REPLY_WORDS = ['had_id', 'no_id'] as const;
export type TokenReplyWord = (typeof TOKEN_REPLY_WORDS)[number];

export interface CopiesCount {
  outcome: CopiesOutcome;
  /** Both counts cover only the page read, even if Drive lists another page.
   *  No counts without a valid page. */
  owned?: CopyBucket;
  notOwned?: CopyBucket;
}

const id = z.string().check(z.minLength(1));
const IDENTITY_BODIES: Record<IdentityProvider, z.ZodMiniType> = {
  // Request user(permissionId) in Drive’s about fields.
  'google-drive': z.object({ user: z.object({ permissionId: id }) }),
  dropbox: z.object({ account_id: id }),
  github: z.object({ id: z.number().check(z.int(), z.positive()) }),
};

function failedStatus(status: number): 'refused' | 'unreachable' {
  return status === 401 || status === 403 ? 'refused' : 'unreachable';
}

const isObject = (body: unknown): boolean => typeof body === 'object' && body !== null && !Array.isArray(body);

/** Null status means no response. An unparseable body is passed as undefined. */
export function classifyIdentityRead(provider: IdentityProvider, status: number | null, body: unknown): IdentityOutcome {
  if (status === null) return 'unreachable';
  if (status < 200 || status > 299) return failedStatus(status);
  if (!isObject(body)) return 'malformed';
  return IDENTITY_BODIES[provider].safeParse(body).success ? 'ok' : 'missing';
}

/** Never keep the Dropbox token reply itself. */
export function classifyTokenReply(reply: unknown): TokenReplyWord {
  return IDENTITY_BODIES.dropbox.safeParse(reply).success ? 'had_id' : 'no_id';
}

const copiesBody = z.object({
  files: z.array(z.object({ ownedByMe: z.boolean() })),
  nextPageToken: z.optional(z.string()),
  incompleteSearch: z.optional(z.boolean()),
});

export function copyBucket(n: number): CopyBucket {
  return n <= 0 ? '0' : n === 1 ? '1' : '2+';
}

export function classifyCopies(status: number | null, body: unknown): CopiesCount {
  if (status === null) return { outcome: 'unreachable' };
  if (status < 200 || status > 299) return { outcome: failedStatus(status) };
  const parsed = copiesBody.safeParse(body);
  if (!parsed.success) return { outcome: 'incomplete' };
  const owned = parsed.data.files.filter((f) => f.ownedByMe).length;
  const partial = !!parsed.data.nextPageToken || parsed.data.incompleteSearch === true;
  return { outcome: partial ? 'incomplete' : 'ok', owned: copyBucket(owned), notOwned: copyBucket(parsed.data.files.length - owned) };
}
