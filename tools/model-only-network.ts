import net from 'net';

// Import first in a tool that runs a bot's code but must not act for it. Every TCP or
// local socket its main thread opens (fetch, https, a database client) goes through this
// method, and only the model is let through. Not covered: UDP, worker threads, child processes.
const MODEL_HOST = 'api.anthropic.com';
const connect = net.Socket.prototype.connect as (this: net.Socket, ...args: unknown[]) => net.Socket;

net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  // Node passes its own calls on as one [options, callback] array.
  const [target] = args.flat() as Array<{ host?: string } | undefined>;
  if (target?.host === MODEL_HOST) return connect.apply(this, args);
  // Fail as a dead connection does, a tick later, so each caller handles it its own way.
  process.nextTick(() => this.destroy(new Error('Dry run: refused a connection that is not the model call')));
  return this;
} as typeof net.Socket.prototype.connect;
