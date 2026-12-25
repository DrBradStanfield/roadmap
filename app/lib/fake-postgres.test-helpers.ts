/** A small Postgres stand-in on 127.0.0.1 for the real `pg` driver. It holds one synthetic Shopify session. */
import net from 'node:net';

const text = (s: string) => Buffer.from(`${s}\0`);
const int16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const message = (type: string, ...body: Buffer[]) => Buffer.concat([Buffer.from(type), int32(Buffer.concat(body).length + 4), ...body]);
/** One row of text columns (type 25), booleans (type 16) by name. */
const row = (values: Record<string, string>) => Buffer.concat([
  message('T', int16(Object.keys(values).length), ...Object.keys(values).flatMap((name) =>
    [text(name), int32(0), int16(0), int32(/^(isOnline|exists)$/.test(name) ? 16 : 25), int16(-1), int32(-1), int16(0)])),
  message('D', int16(Object.keys(values).length), ...Object.values(values).flatMap((v) => [int32(v.length), Buffer.from(v)])),
]);
const READY = message('Z', Buffer.from('I'));

export function fakePostgres(shop: string) {
  const sockets = new Set<net.Socket>();
  const answer = (sql: string) => {
    if (db.mode === 'refuse' && sql.includes('TABLE IF NOT EXISTS "shopify_sessions"')) return message('E', text('C42501'), text('Mpermission denied'), text(''));
    const rows = sql.includes('SELECT EXISTS') ? [row({ exists: 't' })]
      : sql.includes('SELECT * FROM shopify_sessions_migrations') ? [row({ migration_name: 'done' })]
      : sql.includes('SELECT * FROM "shopify_sessions"') ? [row({ id: `offline_${shop}`, shop, state: 's', isOnline: 'f', accessToken: 'test-token-good' })] : [];
    return Buffer.concat([...rows, message('C', text('OK'))]);
  };
  const server = net.createServer((socket) => {
    sockets.add(socket.on('error', () => {}).on('close', () => sockets.delete(socket)));
    let loggedIn = false, sql = '', data = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      while (db.mode !== 'silent' && data.length >= 5) {
        const size = loggedIn ? data.readInt32BE(1) + 1 : data.readInt32BE(0);
        if (data.length < size) break;
        const type = loggedIn ? String.fromCharCode(data[0]) : 'log-in';
        if (type === 'Q' || type === 'P') db.queries.push(sql = data.toString('utf8', 5, size));
        data = data.subarray(size);
        loggedIn = true;
        if (type === 'log-in') socket.write(Buffer.concat([message('R', int32(0)), READY]));
        else if (type === 'X') socket.end();
        else if (db.mode !== 'mute' && type === 'Q') socket.write(Buffer.concat([answer(sql), READY]));
        else if (db.mode !== 'mute' && type === 'S') socket.write(Buffer.concat([message('1'), message('2'), answer(sql), READY]));
      }
    });
  });
  const db = {
    /** `silent` takes a connection and says nothing, `mute` answers only the log-in, `refuse` fails the session table's set-up. */
    mode: 'ok' as 'ok' | 'silent' | 'mute' | 'refuse',
    port: 0, queries: [] as string[], open: () => sockets.size,
    up: () => new Promise<void>((done) => server.listen(db.port, '127.0.0.1', () => { db.port = (server.address() as net.AddressInfo).port; done(); })),
    closeIdle: () => sockets.forEach((s) => s.end()),
    down: () => new Promise<void>((done) => { sockets.forEach((s) => s.destroy()); server.close(() => done()); }),
  };
  return db;
}
