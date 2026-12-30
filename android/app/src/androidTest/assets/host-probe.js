// A stand-in engine: small doors that show what the host does at its edges.
const deeper = (n) => deeper(n + 1) + 1;
const acts = {
  overflow: () => deeper(0),
  fill: () => {
    const held = [];
    for (;;) held.push(new Array(100000).fill(held.length));
  },
  nothing: () => undefined,
  globals: () => ({ ok: true, value: String([Object.keys(__native).sort(), crypto.randomUUID().length]) }),
  size: () => ({ ok: true, value: String(__native.utf8Encode('abc').byteLength) }),
};

globalThis.HealthEngine = {
  engineVersion: 1,
  planJson: (text) => ({ ok: true, value: __native.utf8Decode(__native.utf8Encode(text)) }),
  numberJson: (act) => acts[act](),
  documentOriginal: (id) => Promise.resolve({ ok: true, value: __native.utf8Encode(id) }),
  documentSave: (record, extraction, choice, original) =>
    Promise.resolve({ ok: true, value: JSON.stringify([...new Uint8Array(original)]) }),
  cloudFlush: () => new Promise((resolve) => __native.setTimer(50, () => resolve({ ok: true, value: 'later' }))),
  cloudClose: () => new Promise(() => {}),
  cloudRefresh: () => {
    let ran = 'cleared';
    const timer = __native.setTimer(10, () => { ran = 'ran'; });
    __native.clearTimer(timer);
    return new Promise((resolve) => __native.setTimer(60, () => resolve({ ok: true, value: ran })));
  },
  cloudErase: (url) => new Promise((resolve) => {
    __native.http('POST', url, '{"authorization":"Bearer native-token:dropbox"}', null,
      (status, statusText, headers, body, error, why) => resolve({ ok: true, value: JSON.stringify([status, error, why]) }));
  }),
};
