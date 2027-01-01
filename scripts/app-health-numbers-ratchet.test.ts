// US-64 AC60: app code never compares a health value with a number of its own. The engine (packages/health-core) decides and every
// app reads its answer. Each past break gave two answers on one screen: BMI over 25 and 28 (0d491d0c7), age 65 for the blood
// pressure target (6b47168f8), 20 pack-years where the plan said 15 (167189aee). docs/gotchas/clinical.md has the first two.
//
// All three languages are read as text. Not seen: a neutral name (`value > 130`), a value under a new name (`if let v = bmi, v > 25`),
// a number in a table or given to a helper, a comparison with an engine limit, and the .liquid files. 0 passes: "more than 0" asks whether there is a value.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { measures } from '../packages/health-core/src/apple-health-display';
import { LAB_CATALOG } from '../packages/health-core/src/lab-catalog';
import { TYPED_NUMBER_FIELDS } from '../packages/health-core/src/typed-number';
import { METRIC_TYPES } from '../packages/health-core/src/validation';
import { ROOT } from './file-size-baseline.mjs';

type Entry = [file: string, code: string, why: string];
/** Comparisons that may stay, each with its reason. "Real" marks a copy of an engine number: take it out when the app reads the engine. */
const LISTED: Entry[] = [
  ['ios/HealthRoadmap/Onboarding/OnboardingSteps.swift', 'year < DayText.earliestBirthYear', 'real: BIRTH_YEAR_MIN, a copy that shared-constants.test.ts holds equal (US-25 AC42)'],
  ['widget-src/src/components/AboutYou.tsx', 'birthYear min="1900"', "real: BIRTH_YEAR_MIN, which identityFieldRange('birthYear') gives"],
  ['app/lib/mcp-corrections.server.ts', 'age > MAX_CORRECTION_AGE_DAYS', 'the age of a saved row in days, not of a person'],
  ['ios/HealthRoadmap/MyData/SupplementSheet.swift', 'abs(dose) < 1e15', 'how a large number prints'],
  ['widget-src/src/components/HeightField.tsx', 'inputs.heightCm! < 30.48', 'unit maths: 30.48 cm is one foot'],
];

const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
/** `effectiveBmi`, `total_cholesterol` and `eGFR` as lower-case words. */
const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** The engine's own fields, so a new one counts by itself. A field also counts without its specimen or its screening: `ldl`, `packYears`. */
const typed = [...read('packages/health-core/src/types.ts').matchAll(/^export interface (?:HealthInputs|HealthResults|ScreeningInputs)\b[\s\S]*?^}/gm)].flatMap((m) => [...m[0].matchAll(/^ {2}(\w+)\??: number;/gm)].map((f) => f[1]));
const FIELDS = new Set([...typed, ...METRIC_TYPES, ...LAB_CATALOG.map((e) => e.key), ...measures.map((m) => m.key), ...Object.keys(TYPED_NUMBER_FIELDS), 'sys', 'dia', 'whtr']
  .map((f) => words(f).join('_')).flatMap((f) => [f, f.replace(/_(c|bp|value)$/, ''), f.replace(/^(lung|prostate|lab|colorectal)_/, '')]).map((f) => f.replace(/_/g, '')).filter((f) => f !== 'value'));
const isHealth = (name: string) => words(name).some((_, i, w) => [1, 2, 3, 4, 5].some((n) => FIELDS.has(w.slice(i, i + n).join(''))) && !/^(ms|seconds|minutes|hours|days|width|height|index|count)$/.test(w.at(-1)!));

type Hit = { file: string; line: number; code: string };
const NUM = String.raw`-?\d[\d_]*(?:\.\d+)?(?:e\d+)?[fFL]?\b`;
const CALL = String.raw`\((?:[^()\n]|\([^()\n]*\))*\)`;
const NAME = String.raw`[A-Za-z_$](?:[\w$]|[?!]*\.(?=[A-Za-z_])|${CALL}|\[[^\]\n]*\]|[?!]+(?=[.\[) ]))*`;
const SIDE = `(?<![\\w$.])(${NAME}|${NUM})`;
const FORMS = [
  `${SIDE}\\s*[<>]=?\\s*\\(*${SIDE}`, // bmi > 25, 25 < bmi
  `(${NAME})\\s+!?in\\s+\\(?${SIDE}\\s*(?:\\.\\.|until)`, // age in 50..75
  `${SIDE}?\\s*\\.\\.[.<]\\s*(${NUM}|${NAME})?\\)?\\s*(?:\\.contains\\(|~=\\s*)(${NAME})`, // (50...75).contains(age), 50...75 ~= age
  `\\b(?:min|max|minOf|maxOf)\\(\\s*${SIDE}\\s*,\\s*${SIDE}\\s*\\)`, // Math.min(age, 90)
  `(${NAME})\\.coerce(?:In|AtLeast|AtMost)\\(\\s*${SIDE}`,
].map((f) => new RegExp(f, 'g'));

/** The last name that says something: `ldl.value` and `Number(inputs.ldlC ?? 0)` read ldl, `ldl.length` reads a count. */
function healthIn(side: string): boolean {
  const names = side.replace(/\?\?.*?(?=\)|$)/g, '').match(/[A-Za-z_$][\w$]*/g) ?? [];
  while (/^(value|latest|shown|raw|magnitude|rounded|to(Int|Long|Float|Double)|roundToInt)$/.test(names.at(-1) ?? '')) names.pop();
  return !/\.(length|size|count|index\w*|time|getTime|toFixed)\b/.test(side) && names.length > 0 && (isHealth(names.at(-1)!) || (/\(/.test(side) && names.some(isHealth)));
}

/** Names that stand for one typed number. `let` is fixed in Swift and changes in TypeScript. */
const constantsOf = (file: string, code: string) => [...code.matchAll(new RegExp(`\\b(?:const|val${/swift$/.test(file) ? '|let' : ''})\\s+(\\w+)(?:\\s*:\\s*\\w+)?\\s*=\\s*(?!0\\b(?!\\.))${NUM}\\s*(?:as const\\s*)?(?:;|$)`, 'gm'))].map((m) => m[1]);

/** `limits` holds the names that stand for a typed number in the app's other files. */
function scan(file: string, source: string, limits: Set<string> = new Set()): Hit[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(^|[^:"'])\/\/[^\n]*/g, (m, a = '') => a + m.slice(a.length).replace(/[^\n]/g, ' '))
    .replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => (m.includes(' ') ? `"${' '.repeat(m.length - 2)}"` : m));
  const own = new Set(constantsOf(file, code));
  const last = (s: string) => s.split('.').pop()!;
  const literal = (s: string) => /^-?\d/.test(s);
  const isNumber = (s: string) => (literal(s) ? Number.parseFloat(s) !== 0 : own.has(last(s)) || (/^[A-Z]/.test(s) && limits.has(last(s))));
  const hits: Hit[] = [];
  const add = (at: number, text: string) => hits.push({ file, line: code.slice(0, at).split('\n').length, code: text.replace(/\s+/g, ' ').trim() });
  for (const form of FORMS) for (const m of code.matchAll(form)) {
    const sides = m.slice(1).filter(Boolean);
    // `n > BMI_LIMIT` names its value in the limit.
    if (sides.some(isNumber) && sides.some((s) => healthIn(s)) && sides.some((s) => !literal(s) && !isNumber(s))) add(m.index, m[0]);
  }
  for (const m of code.matchAll(/^( *).*?\b(?:switch|when)\s*\(?([^{\n]*?)\)?\s*\{([\s\S]*?)^\1\}/gm)) {
    if (healthIn(m[2])) for (const c of m[3].matchAll(/^\s*(?:case|in)?\s*([.<]*\d[^:\n]*?)\s*(?::|->)/gm)) if (/[1-9]/.test(c[1])) add(m.index + m[0].indexOf(c[0]) + 1, `switch ${m[2].trim()}: ${c[1]}`);
  }
  // A box: its name stands before its range.
  for (const m of code.matchAll(/\s((?:min|max)=["{]+[\d.]+["}]+)/g)) {
    const id = [...code.slice(Math.max(0, m.index - 1500), m.index).matchAll(/\s(?:id|name|field|metric)="([\w-]+)"/g)].pop()?.[1];
    if (id && /[1-9]/.test(m[1]) && isHealth(id)) add(m.index + 1, `${id} ${m[1]}`);
  }
  return hits;
}

/** The website, the server's pages and mail, the iPhone app and the Android app. health-core and ios/engine are the engine. */
const isApp = (f: string) => /^(widget-src|app|extensions|ios\/HealthRoadmap|android)\/.*\.(tsx?|jsx?|mjs|swift|kt)$/.test(f)
  && !/\.(test|spec|fixtures?|test-helpers)\.|\/(testing|fixtures|assets|test|androidTest|[Gg]enerated)\/|\.d\.ts$|\/vite\./.test(f);
function scanApps(files: string[], text = read): Hit[] {
  const limits = new Set(files.flatMap((f) => constantsOf(f, text(f))));
  return files.flatMap((f) => scan(f, text(f), limits));
}
const appFiles = () => execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split('\0').filter((f) => isApp(f) && existsSync(join(ROOT, f)));

/** What to say for each comparison that no entry names. A second copy of a listed one is new. */
function fresh(hits: Hit[], entries: Entry[]): string[] {
  const left = entries.map(([file, code]) => `${file}\n${code}`);
  return hits.filter((h) => { const i = left.indexOf(`${h.file}\n${h.code}`); if (i >= 0) left.splice(i, 1); return i < 0; }).map((h) => `${h.file}:${h.line} compares a health value with the app's own number: ${h.code}
  Repair: ask the engine. Read the decision (the plan's card, a tier, a target, a yes or no), not the number. Search packages/health-core/src for the function that
  already decides this question. Do not put another number or an engine limit in its place: that is still a decision in the app, and this check does not see it.
  If the engine has no answer, the rule is new there and Brad decides it.
  If it decides nothing about health (unit maths, layout), add to LISTED in scripts/app-health-numbers-ratchet.test.ts: [${JSON.stringify(h.file)}, ${JSON.stringify(h.code)}, 'why'],`);
}

describe('app code never compares a health value with a number of its own (US-64 AC60)', () => {
  it('finds no comparison outside the list', () => {
    const files = appFiles();
    for (const part of ['widget-src/src/', 'app/', 'ios/HealthRoadmap/', 'android/app/src/main/']) expect(files.filter((f) => f.startsWith(part)).length, part).toBeGreaterThan(5);
    const hits = scanApps(files);
    const found = fresh(hits, LISTED);
    expect(found, `\n${found.join('\n\n')}\n`).toEqual([]);
    // Only a new one fails. A listed one that is gone prints a note (Brad 2026-11-28, as in file-size-ratchet.test.ts).
    for (const [file, code] of LISTED) if (!hits.some((h) => h.file === file && h.code === code)) console.warn(`${file} no longer holds: ${code}. Not a failure: please remove it from LISTED.`);
  });

  it.each([
    ['0d491d0c7', 'a.tsx', 'if (!mode && effectiveBmi !== undefined && effectiveBmi > 25) mode = effectiveBmi > 28 || hba1cElevated;', 2],
    ['6b47168f8', 'a.tsx', 'const sysTarget = age != null && age >= 65 ? 130 : 120;', 1],
    ['167189aee', 'a.tsx', '{scr.lungPackYears !== undefined && scr.lungPackYears >= 20 && <Row />}', 1],
    ['reversed', 'a.ts', 'if (60 < results.age!) a();', 1],
    ['a constant', 'a.ts', 'const LIMIT = 25; if (bmi > LIMIT) a();', 1],
    ['a clamp', 'a.ts', 'const shown = Math.min(age, 90);', 1],
    ['a box', 'a.tsx', '<input id="systolicBp" min={60} max="250" />', 2],
    ['Swift', 'a.swift', 'static let limit: Double = 25\nlet a = bmi > Self.limit, b = (50...75).contains(profile.age)', 2],
    ['a Swift switch', 'a.swift', 'switch age {\ncase ..<50: a()\ncase 50...75: b()\ndefault: c()\n}', 2],
    ['Kotlin', 'a.kt', 'val a = profile.age!! in 50..75\nval b = bmi.coerceIn(15.0, 40.0)\nval c = ldl.value.toDouble() > 2.6', 3],
    ['a Kotlin when', 'a.kt', 'when (age) {\n in 50..75 -> a()\n else -> b()\n}', 1],
    ['no limit', 'a.ts', "if (bmi > 0 || ldl > LDL_THRESHOLDS.high || res.status >= 500) a(); /* bmi > 25 */ // bmi > 25", 0],
    ['a size or a count', 'a.swift', 'if frame.height > 44 || sleepBarWidth > 120 || ages.count > 3 || ageMs > 1000 { Text("bmi > 25") }', 0],
  ])('%s', (_, file, code, n) => expect(scan(file, code)).toHaveLength(n));

  it('a limit in another file counts, a second copy is new, and the message names the place', () => {
    expect(scan('a.kt', 'val ok = age >= Limits.ADULT', new Set(['ADULT']))).toHaveLength(1);
    const [hit] = scan('a.kt', '\nval old = age > 65');
    expect(fresh([hit, hit], [['a.kt', hit.code, 'a reason']])).toHaveLength(1);
    expect(fresh([hit], [])[0]).toContain("a.kt:2 compares a health value with the app's own number: age > 65");
  });
});
