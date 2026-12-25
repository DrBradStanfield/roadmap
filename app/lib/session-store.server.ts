import { PostgreSQLSessionStorage } from '@shopify/shopify-app-session-storage-postgresql';
import { safeErrorFields } from './safe-error-fields.server';
import { captureAllowListedWarning } from './sentry-allow-listed.server';

const DB_LIMIT_MS = 10_000;
const RETRY_WAIT_MS = 1_000;

type SessionStore = Omit<PostgreSQLSessionStorage, 'ready' | 'disconnect'>;

// Private fields of the library's store. `client`, or its `pool`, is missing when the URL cannot be read.
interface StoreInternals {
  client?: { pool?: { options: object; on(event: 'error', listener: (error: unknown) => void): void; end(): Promise<void> } };
  migrator: { ready: Promise<void> };
}

// The error's own text can name the database host or user, so only its code is logged and none of it is sent.
function warn(message: string, error: unknown): void {
  console.error(message, safeErrorFields(error).code);
  captureAllowListedWarning(message, ['session-store', message], {});
}

function setUp(url: string): Promise<SessionStore> {
  const store = new PostgreSQLSessionStorage(url);
  const { client, migrator } = store as unknown as StoreInternals;
  if (client?.pool) {
    Object.assign(client.pool.options, { connectionTimeoutMillis: DB_LIMIT_MS, query_timeout: DB_LIMIT_MS });
    client.pool.on('error', (error) => warn('Session store: an idle database connection closed', error));
  }
  migrator.ready.catch(() => {});
  return store.ready.then(() => store, (error) => {
    void client?.pool?.end();
    throw error;
  });
}

export function createSessionStore(url: string): SessionStore {
  let current: Promise<SessionStore> | undefined;
  let pause: Promise<void>;
  const attempt = (started: Promise<SessionStore>) => started.catch((error) => {
    current = undefined;
    pause = new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
    throw error;
  });
  const ready = () => (current ??= attempt(pause.then(() => setUp(url))));

  current = attempt(setUp(url));
  current.catch((error) => warn('Session store: database set-up failed at start', error));

  return {
    storeSession: async (session) => (await ready()).storeSession(session),
    loadSession: async (id) => (await ready()).loadSession(id),
    deleteSession: async (id) => (await ready()).deleteSession(id),
    deleteSessions: async (ids) => (await ready()).deleteSessions(ids),
    findSessionsByShop: async (shop) => (await ready()).findSessionsByShop(shop),
  };
}
