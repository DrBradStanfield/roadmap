#!/usr/bin/env tsx
// No network, no model, no telemetry.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isCoreRow } from '../packages/health-core/src/core-rows';
import { BACKUPS_KEPT, FileAdapter } from '../packages/health-core/src/file-adapter';
import { formatValue, formatGradedOrLimit, withComparator } from '../packages/health-core/src/lab-limits';
import { readableSlotRow } from '../packages/health-core/src/mcp-tool-contract';
import { latestDayOnEarth } from '../packages/health-core/src/merge';
import { asText, effectiveComparator } from '../packages/health-core/src/readable-rows';
import { oneLine, PlanError } from '../packages/health-core/src/plan';
import {
  appendLabValue,
  appendMeasurement,
  correctValue,
  type EditResult,
} from '../packages/health-core/src/record-edits';
import { appendPressurePair } from '../packages/health-core/src/record-edits-pressure';
import { PRESSURE_NEEDS_BOTH } from '../packages/health-core/src/pressure-halves';
import type { FileLabValue, FileMeasurement, RoadmapFile } from '../packages/health-core/src/roadmap-file';
import { recordSync } from '../packages/health-core/src/roadmap-doc';
import { describeStorageFailure, isStorageFailure } from '../packages/health-core/src/sync-manager';
import { UNIT_DEFS, type MetricType } from '../packages/health-core/src/units';

export const HELP = `edit_record — add and correct values in your own record file.

  npx tsx tools/edit-record.ts add <file> --metric ldl --value 2.1
  npx tsx tools/edit-record.ts add <file> --metric ldl --value 81 --unit mg/dL --date 2026-08-14
  npx tsx tools/edit-record.ts add <file> --metric systolic_bp --value 120 --diastolic 80
  npx tsx tools/edit-record.ts add <file> --test ferritin --value 210 --unit "µg/L"
  npx tsx tools/edit-record.ts correct <file> --id <rowId> --value 2.3

add        --metric  one of the app's core metrics (ldl, hba1c, weight, …), stored
                     in SI units; --unit converts from the other unit system.
                     A blood test is stored in labValues as a core row
                     (core: true); weight, waist and blood pressure in
                     measurements.
           --diastolic  a blood pressure is both numbers: --metric systolic_bp,
                     the top number as --value, the bottom as --diastolic. One
                     half alone is refused unless that day holds the other.
           --test    any blood test, by name (ferritin, tsh, "LDL Cholesterol", …);
                     --unit is required and is the unit the LAB printed. A core
                     blood test's name writes its core row, as --metric does; a
                     catalogued test is stored in the catalogue's SI unit, and a
                     spelling it does not know for that test is refused, naming
                     the ones it takes. A test the catalogue does not know is
                     stored in the unit it was reported in.
           --date    the clinical date (YYYY-MM-DD). Defaults to today; a future
                     date is refused. One value per metric per day — a day that
                     already has a value is refused, and you correct it instead.
correct    --id      the row id to correct (get-plan --json shows them). The new
                     row keeps the ORIGINAL date; the old row becomes
                     entered-in-error. Nothing is ever deleted or overwritten.
                     --expect <n> refuses the correction unless the row holds
                     that value now — worth passing from a script.
                     --unit converts, as it does for add — for a core metric and
                     a catalogued test alike. Leave it off when the number is
                     already in the unit the row is stored in.
                     One number per run: each number of a blood pressure has
                     its own row.

Before writing, the record is copied to <file>.bak-<ISO> (the last ${BACKUPS_KEPT} are kept)
and the new version is written through a temp file, so a failed write cannot
leave you with half a record.

The file format and the rules this enforces: docs/agent-access.md
`;


const FLAGS = ['--metric', '--test', '--value', '--diastolic', '--unit', '--date', '--id', '--expect'] as const;
type Flag = typeof FLAGS[number];

const TAKES: Record<'add' | 'correct', readonly string[]> = {
  add: ['--metric', '--test', '--value', '--diastolic', '--unit', '--date'],
  correct: ['--id', '--value', '--unit', '--expect', '--date'], // runCorrect refuses --date in its own words.
};
const CORRECT_BOTH = "To correct both numbers of a blood pressure, run correct once for each, with that number's own --id and --value: " +
  'the bottom number first when lowering them, the top number first when raising them. `get-plan --json` shows the row ids.';

interface Args {
  command: string;
  path: string;
  flags: Partial<Record<Flag, string>>;
}

export function parseArgs(argv: string[]): Args {
  const [command, ...rest] = argv;
  const flags: Partial<Record<Flag, string>> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    if (!(FLAGS as readonly string[]).includes(token)) {
      throw new PlanError(`Unknown option ${token}`, 'Run with --help for the options.');
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PlanError(`${token} needs a value`, 'Run with --help for the options.');
    }
    if (flags[token as Flag] !== undefined) throw new PlanError(`${token} is given twice`, 'Give each option once. Nothing was written.');
    flags[token as Flag] = value;
    i++;
  }
  if (positional.length === 0) throw new PlanError('No record file given', 'Run `npx tsx tools/edit-record.ts --help` for usage.');
  if (positional.length > 1) throw new PlanError(`Unexpected argument ${positional[1]}`, 'One record file per run.');
  return { command, path: positional[0], flags };
}

// Number reads empty or blank input as zero, which would land on a clinical row.
// An infinite --expect matches every row holding a finite value.
const DECIMAL = /^-?(\d+(\.\d*)?|\.\d+)$/;

function numberFlag(args: Args, flag: Flag): number {
  const raw = args.flags[flag];
  if (raw === undefined) throw new PlanError(`${flag} is required`, 'Run with --help for the options.');
  const value = Number(raw.trim());
  if (!DECIMAL.test(raw.trim()) || !Number.isFinite(value)) throw new PlanError(`${flag} must be a number, not "${raw}"`, 'Try `--value 2.1`.');
  return value;
}


type Row = FileMeasurement | FileLabValue;

function rowName(row: Row): string {
  return 'metricType' in row ? row.metricType : row.metricName;
}

function coreMetricOf(row: Row): MetricType | undefined {
  return 'metricType' in row || isCoreRow(row) ? (rowName(row) as MetricType) : undefined;
}

const UNREADABLE = 'a value this app cannot read';

// Never echo a value no reader can read. It may be anything.
function shownValue(row: Row, file: RoadmapFile, raw = false): string {
  if (!readableSlotRow(row)) return UNREADABLE;
  const comparator = 'metricType' in row ? effectiveComparator(file.measurements, row) : effectiveComparator(file.labValues, row);
  const metric = coreMetricOf(row);
  if (raw || !metric || !UNIT_DEFS[metric]) return withComparator(String(row.value), comparator);
  // A PSA below 3.0 never prints as 3.0, and one below 6.5 never as 6.5, at any age.
  return (metric === 'psa' ? formatGradedOrLimit : formatValue)(metric, row.value, 'si', comparator);
}

function refuse(result: Extract<EditResult<Row>, { ok: false }>, path: string, file: RoadmapFile): never {
  const held = result.existing;
  if (result.reason === 'slot-occupied' && held) {
    throw new PlanError(
      result.message,
      `That day holds ${shownValue(held, file, true)} (row ${oneLine(held.id)}, ${oneLine(String(held.recordedAt).slice(0, 10))}). ` +
        `Correct it instead: npx tsx tools/edit-record.ts correct ${path} --id ${oneLine(held.id)} --value <new value>`,
    );
  }
  if (result.message.startsWith(PRESSURE_NEEDS_BOTH)) throw new PlanError(result.message, `Nothing was written. ${BOTH_FLAGS}`);
  throw new PlanError(result.message, 'Nothing was written. Run with --help for the options.');
}

const BOTH_FLAGS = 'Give both numbers: --metric systolic_bp --value <top> --diastolic <bottom>.';

interface Change {
  file: RoadmapFile;
  row: Row;
  // The diastolic written with its systolic row.
  paired?: Row;
  unit: string;
  previous?: Row;
}

function runAdd(args: Args, record: RoadmapFile, now: string): Change {
  const { '--metric': metric, '--test': test, '--unit': unit, '--date': date } = args.flags;
  if (!!metric === !!test) {
    throw new PlanError('Give either --metric (a core metric) or --test (a blood test by name)', 'Run with --help for the list.');
  }
  const value = numberFlag(args, '--value');
  const ctx = { now, latestDay: latestDayOnEarth(now) };
  if (args.flags['--diastolic'] !== undefined && metric !== 'systolic_bp') throw new PlanError('--diastolic goes with --metric systolic_bp', BOTH_FLAGS);

  if (metric) {
    const diastolic = args.flags['--diastolic'] === undefined ? undefined : numberFlag(args, '--diastolic');
    const result = diastolic === undefined
      ? appendMeasurement(record, { metricType: metric, value, unit, recordedAt: date, ...ctx })
      : appendPressurePair(record, { systolic: value, diastolic, unit, recordedAt: date, ...ctx });
    if (!result.ok) refuse(result, args.path, record);
    const [row, paired] = 'rows' in result ? result.rows : [result.row];
    return { file: result.file, row, paired, unit: UNIT_DEFS[metric as MetricType]?.canonical ?? '' };
  }
  if (!unit) throw new PlanError('--test needs --unit', 'Give the unit the lab reported, e.g. `--unit "µg/L"`.');
  const result = appendLabValue(record, { metricName: test as string, value, unit, recordedAt: date, ...ctx });
  if (!result.ok) refuse(result, args.path, record);
  // Echo the stored unit. A catalogued test may convert from the flag's unit.
  return { file: result.file, row: result.row, unit: result.row.unit };
}

function runCorrect(args: Args, record: RoadmapFile, now: string): Change {
  const id = args.flags['--id'];
  if (!id) throw new PlanError('correct needs --id', 'Run `npx tsx tools/get-plan.ts <file> --json` to see the row ids.');
  if (args.flags['--date'] !== undefined) throw new PlanError('A correction cannot change the date', 'The new row keeps the original date. Drop --date.');
  const result = correctValue(record, {
    id,
    newValue: numberFlag(args, '--value'),
    unit: args.flags['--unit'],
    // Optional here, required on the hosted server. A human running this sees the file. An agent does not.
    expectedValue: args.flags['--expect'] === undefined ? undefined : numberFlag(args, '--expect'),
    now,
  });
  if (!result.ok) refuse(result, args.path, record);
  const unit = 'metricType' in result.row ? UNIT_DEFS[result.row.metricType as MetricType]?.canonical ?? '' : result.row.unit;
  const previous = [...result.file.measurements, ...result.file.labValues].find((r) => r.id === id);
  return { file: result.file, row: result.row, unit, previous };
}


export async function run(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(HELP);
    return 0;
  }
  let record = 'the record file';
  try {
    const args = parseArgs(argv);
    if (args.command !== 'add' && args.command !== 'correct') {
      throw new PlanError(`Unknown command "${args.command}"`, 'The commands are `add` and `correct`.');
    }
    const takes = TAKES[args.command];
    const extra = Object.keys(args.flags).find((flag) => !takes.includes(flag));
    if (extra) {
      throw new PlanError(`${extra} does not go with ${args.command}`,
        `Nothing was written. ${extra === '--diastolic' ? CORRECT_BOTH : 'Run with --help for the options.'}`);
    }
    record = args.path;
    const now = new Date().toISOString();
    const adapter = new FileAdapter(args.path);
    const sync = recordSync(adapter, 'edit-record-cli', now);
    const file = await sync.load();
    const change = args.command === 'add' ? runAdd(args, file, now) : runCorrect(args, file, now);
    const saved = await sync.save(change.file);

    const { row, paired, unit, previous } = change;
    const verb = args.command === 'add' ? 'Added' : 'Corrected';
    const was = previous ? `${shownValue(previous, file)} → ` : '';
    const line = (written: Row, before: string) => `${verb} ${oneLine(asText(rowName(written)))} ${before}${shownValue(written, change.file)}${unit ? ` ${oneLine(asText(unit))}` : ''}` +
      ` on ${oneLine(String(written.recordedAt).slice(0, 10))} — new row ${oneLine(written.id)}\n`;
    process.stdout.write(
      line(row, was) + (paired ? line(paired, '') : '') +
      (adapter.lastBackup
        ? `Wrote ${oneLine(adapter.path)} (backup: ${oneLine(adapter.lastBackup)})\n`
        : `Wrote ${oneLine(adapter.path)}. No backup kept (erase).\n`),
    );
    if (saved.warning) process.stderr.write(`edit_record: ${oneLine(saved.warning)}\n`);
    return 0;
  } catch (error) {
    const failed = error instanceof PlanError ? error
      : isStorageFailure(error) ? describeStorageFailure(error, record)
      : null;
    if (failed) {
      process.stderr.write(`edit_record: ${oneLine(failed.message)}\n  ${oneLine(failed.hint)}\n`);
      return 1;
    }
    process.stderr.write(`edit_record: ${error instanceof Error ? error.message : String(error)}\n  This is a bug — please report it with the record file's schemaVersion.\n`);
    return 1;
  }
}

// Node gives import.meta.url as the real path and argv[1] as typed.
// A plain comparison can miss a symlinked folder.
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
