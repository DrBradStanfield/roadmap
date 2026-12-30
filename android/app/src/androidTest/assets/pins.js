// Loaded after the engine, in Node and on the phone: one clock, and row ids that start again at each door.
(function () {
  const NOW = Date.parse('2026-10-21T12:30:00.000Z');
  const RealDate = Date;
  globalThis.Date = class Date extends RealDate {
    constructor(...args) {
      super(...(args.length === 0 ? [NOW] : args));
    }
    static now() {
      return NOW;
    }
  };
  let ids = 0;
  globalThis.crypto = { randomUUID: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}` };
  for (const [name, door] of Object.entries(HealthEngine)) {
    if (typeof door !== 'function') continue;
    HealthEngine[name] = (...args) => {
      ids = 0;
      return door(...args);
    };
  }
})();
