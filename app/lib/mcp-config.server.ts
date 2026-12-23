// Never log a URL. OAuth secrets travel in query strings.

// Treat malformed secrets as missing. A 500 reveals more than a 404.
export function isMcpEnabled(): boolean {
  let keys: Buffer[];
  try {
    keys = sealKeys();
  } catch {
    return misconfigured('MCP_SEAL_KEYS');
  }
  if (keys.length === 0) return false;
  try {
    clientHmacKey();
  } catch {
    return misconfigured('MCP_CLIENT_HMAC_KEY');
  }
  return true;
}

const warnedAbout = new Set<string>();

// Log only the variable name, never its value.
function misconfigured(variable: string): false {
  if (!warnedAbout.has(variable)) {
    warnedAbout.add(variable);
    console.error(`[mcp] ${variable} is missing or malformed; the hosted MCP server stays disabled.`);
  }
  return false;
}

// One consent covers both scopes. Neither is enforced separately.
export const MCP_SCOPES = ['health.read', 'health.append'];

// The PRM resource must equal the URL a user types, exactly.
export function issuer(): string {
  return process.env.MCP_ISSUER || 'https://mcp.drstanfield.com';
}

export function resourceUrl(): string {
  return `${issuer()}/mcp`;
}

export function callbackUrl(): string {
  return `${issuer()}/mcp/callback`;
}

// Seal with the first key and accept any. Prepend a key to rotate.
// `kid` must be a fingerprint because prepending renumbers every key.
export function sealKeys(): Buffer[] {
  const raw = process.env.MCP_SEAL_KEYS;
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const key = Buffer.from(part, 'base64');
      if (key.length !== 32) throw new Error('MCP_SEAL_KEYS holds a key that is not 32 bytes');
      return key;
    });
}

// Anthropic freezes auth settings. Rotation forces every affected user
// to remove and re-add the connector. Rotate only with a comms plan.
export function clientHmacKey(): Buffer {
  const raw = process.env.MCP_CLIENT_HMAC_KEY;
  if (!raw) throw new Error('MCP_CLIENT_HMAC_KEY is not configured');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('MCP_CLIENT_HMAC_KEY is not 32 bytes');
  return key;
}

export function resetMcpWarnings(): void {
  warnedAbout.clear();
}
