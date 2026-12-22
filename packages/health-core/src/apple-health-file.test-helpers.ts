import { eraseLater } from './erase-identity';
import { expect, it } from 'vitest';
import { emptied, merge, migrate, readable, takeOver, turnOff, turnOn, writeDays, type AppleHealthFile } from './apple-health-file';

const date = '2025-12-31';
const at = '2025-12-31T12:00:00Z';
const later = '2026-01-01T00:00:00Z';
const ctx = { deviceId: 'A', now: at };
const join = (a: AppleHealthFile, b: AppleHealthFile) => merge(a, b, ctx);
const content = (f: AppleHealthFile) => ({ ...f, meta: { ...f.meta, lamport: 0 } });

function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  };
}

it('US-81 AC2 AC6 AC7 joins seeded triples associatively, commutatively and idempotently', () => {
  const pick = random(81);
  function copy(): AppleHealthFile {
    const generation = pick(5) + 1;
    const floor = pick(generation + 1);
    const active = generation > floor;
    const days: AppleHealthFile['days'] = {};
    for (const d of [date, '2026-01-01', '2026-01-02']) {
      if (!active || !pick(4)) continue;
      days[d] = { w: pick(2) ? 'A' : 'B', n: pick(5) + 1, g: floor + 1 + pick(generation - floor), at: pick(2) ? at : later,
        ...(pick(3) ? { steps: pick(5) } : {}) };
    }
    return { schemaVersion: 1, meta: { lamport: pick(100), erasedAt: pick(2) ? at : null, eraseEpoch: pick(4) ? 0 : 1 },
      sharing: { on: active, generation, floor, writer: active ? ['A', 'B'][pick(2)] : null,
        from: active && pick(2) ? date : null }, days };
  }
  for (let i = 0; i < 1000; i++) {
    const [a, b, c] = [copy(), copy(), copy()];
    const ab = join(a, b);
    expect(ab.meta.lamport).toBe(Math.max(a.meta.lamport, b.meta.lamport) + 1);
    expect(ab).toEqual(join(b, a));
    expect(content(join(a, a))).toEqual(content(a));
    expect(content(join(ab, c))).toEqual(content(join(a, join(b, c))));
  }
});

it('US-81 AC2 AC3 AC6 AC7 converges after offline operations and jumping clocks', () => {
  const pick = random(8181);
  const id = (f: AppleHealthFile) => JSON.stringify([f.meta.eraseEpoch, f.meta.erasedAt]);
  const origins = new Map<number, string>();
  const check = (f: AppleHealthFile) => {
    expect(migrate(JSON.parse(JSON.stringify(f)), ctx)).toStrictEqual(f);
    for (const row of Object.values(readable(f, id(f)).days)) {
      expect(row.g).toBeGreaterThan(f.sharing.floor);
      expect(origins.get(row.steps!)).toBe(id(f));
    }
    return f;
  };
  for (let run = 0; run < 40; run++) {
    origins.clear();
    const devices = ['A', 'B', 'C'];
    const copies = devices.map(() => emptied('[0,null]'));
    const offline: AppleHealthFile[] = [];
    for (let step = 0; step < 60; step++) {
      const i = pick(3), device = devices[i], before = copies[i];
      const now = pick(2) ? at : later;
      const day = pick(2) ? date : '2026-01-01';
      const old = before.days[day];
      offline.push(before);
      let f = before;
      switch (pick(9)) {
        case 0: f = emptied(JSON.stringify([before.meta.eraseEpoch + 1, now])); break;
        case 1: f = turnOff(before); break;
        case 2: case 3: f = join(before, offline[pick(offline.length)]); break;
        case 4: f = join(before, copies[pick(3)]); break;
        default: {
          if (!before.sharing.on) f = turnOn(before, device, id(before));
          else if (before.sharing.writer !== device) f = takeOver(before, device, date);
          else {
            const remove = !pick(3);
            origins.set(step + 1, id(before));
            const readings = remove ? { deleted: [{ day, measure: 'steps' as const }] }
              : { days: { [day]: { steps: step + 1 } } };
            f = writeDays(before, device, readings, now) ?? before;
            if (remove) expect(join(f, before).days[day]?.steps).toBeUndefined();
            else if (old?.steps !== undefined && day < (before.sharing.from ?? '') && (old.g < before.sharing.generation || old.w !== device || old.inherited))
              expect(f.days[day]).toEqual(old);
          }
        }
      }
      copies[i] = check(f);
      const [a, b, c] = copies;
      const merged = check(join(join(a, b), c));
      for (const [x, y, z] of [[a, b, c], [b, c, a], [c, a, b]]) {
        expect(content(join(x, join(y, z)))).toEqual(content(merged));
        expect(content(join(join(z, y), x))).toEqual(content(merged));
      }
      for (const copy of [...copies, before]) {
        expect(eraseLater(id(copy), id(merged))).toBe(false);
        if (id(copy) !== id(merged)) expect(readable(copy, id(merged)).days).toEqual({});
        else {
          expect(merged.sharing.floor).toBeGreaterThanOrEqual(copy.sharing.floor);
          for (const [key, row] of Object.entries(copy.days)) {
            const kept = merged.days[key];
            if (row.g <= merged.sharing.floor) continue;
            expect(kept).toBeDefined();
            if (row.steps === undefined && kept.steps !== undefined)
              expect(kept.g > row.g || (kept.g === row.g && (kept.w > row.w ||
                (kept.w === row.w && kept.n > row.n)))).toBe(true);
          }
        }
      }
    }
  }
});
