(function () {
  const kotlin = globalThis.__kotlin;
  const callbacks = new Map();
  let lastId = 0;

  const keep = (run) => {
    callbacks.set(++lastId, run);
    return lastId;
  };
  const toKotlin = (value) => {
    if (typeof value === 'function') return keep(value);
    return value instanceof ArrayBuffer ? new Int8Array(value) : value;
  };
  const toEngine = (value) => (value instanceof Int8Array ? value.buffer : value);
  const native = (name) => (...args) => toEngine(kotlin.native(name, ...args.map(toKotlin)));

  const reads = new Map();
  const inbox = (request, bytes, done) => {
    const { kind, id } = JSON.parse(request);
    const forget = () => {
      callbacks.delete(reads.get(id));
      reads.delete(id);
    };
    if (kind === 'cancelRead') forget();
    if (kind === 'read') reads.set(id, keep((text) => {
      forget();
      done(text);
    }));
    const result = kotlin.native('inbox', request, toKotlin(bytes ?? null), reads.get(id) ?? null);
    if (kind === 'read' && result !== '{}') forget();
    return result;
  };

  const natives = Object.fromEntries(kotlin.natives().map((name) => [name, native(name)]));
  for (const name of ['cancelHttp', 'clearTimer']) {
    const stop = natives[name];
    natives[name] = (id) => {
      callbacks.delete(id);
      stop(id);
    };
  }
  natives.pending = (op, exchange) => {
    if (op === 'get' && exchange) exchange.read = kotlin.native('pendingErase', exchange.write ?? null, exchange.expected ?? null);
    return kotlin.native('pending', op);
  };

  globalThis.console = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
  globalThis.crypto = { randomUUID: native('randomUUID') };
  globalThis.__native = natives;

  const answer = (id, value) => {
    if (value !== null && typeof value === 'object' && typeof value.ok === 'boolean') {
      if (!value.ok) return kotlin.answer(id, 'failure', JSON.stringify(value));
      value = value.value;
    }
    if (typeof value === 'string') return kotlin.answer(id, 'text', value);
    if (value instanceof ArrayBuffer) return kotlin.answer(id, 'bytes', new Int8Array(value));
    return kotlin.answer(id, 'threw', 'the engine returned no text');
  };
  const threw = (id, error) => kotlin.answer(id, 'threw', String(error));

  globalThis.__host = {
    call(id) {
      try {
        const [name, ...args] = kotlin.take(id);
        const door = globalThis.HealthEngine[name];
        if (door === undefined) return kotlin.answer(id, 'missing', name);
        if (name === 'inboxStart') {
          if (typeof HealthEngine.inboxRunJson !== 'function') return kotlin.answer(id, 'missing', name);
          args[0] = inbox;
        }
        if (name === 'cloudErase' && args[2] === true) args[2] = native('keepChat');
        if (name === 'uploadSaveJson') args[6] = (file) => toEngine(kotlin.original(id, file));
        const split = name === 'uploadStepJson' && args.length === 7 && args.pop() === 'split';
        const result = door(...args.map(toEngine));
        if (split && result.ok) {
          const { state, effects } = JSON.parse(result.value);
          const answered = state.files?.filter(f => f.status.s === 'read').map(f => f.id) ?? [];
          return answer(id, JSON.stringify({ state: JSON.stringify(state), effects, answered }));
        }
        if (typeof result?.then !== 'function') return answer(id, result);
        result.then((value) => answer(id, value), (error) => threw(id, error));
        kotlin.answer(id, 'promised', name);
      } catch (error) {
        threw(id, error);
      }
    },
    callBack(id) {
      const [callback, ...args] = kotlin.take(id);
      const run = callbacks.get(callback);
      callbacks.delete(callback);
      run?.(...args.map(toEngine));
    },
  };
})();
