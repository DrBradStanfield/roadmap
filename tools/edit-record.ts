#!/usr/bin/env tsx
/**
 * edit_record — add and correct values in your own record file (US-31).
 *
 * The other half of `get-plan.ts`: that one reads the record and computes the
 * plan, this one writes to it. It is deliberately THIN. Every rule about what
 * a legal write is — slots, corrections, ranges, catalogue keys, clocks —
 * lives in `packages/health-core/src/record-edits.ts`, so this CLI and the
 * hosted MCP server enforce the same thing. What lives here is the shell: how
 * a person says it, and how the bytes reach the disk without losing the file.
 *
 * Usage:
 *   npx tsx tools/edit-record.ts add <file> --metric ldl --value 2.1 [--unit mg/dL] [--date 2026-08-14]
 *   npx tsx tools/edit-record.ts add <file> --metric systolic_bp --value 120 --diastolic 80 [--date …]
 *   npx tsx tools/edit-record.ts add <file> --test ferritin --value 210 --unit "µg/L" [--date …]
 *   npx tsx tools/edit-record.ts correct <file> --id <rowId> --value 2.3
 *
 * Safety: the bytes move through `SyncManager` over a `FileAdapter`, and the
 * original is copied to `health-roadmap.json.bak-<ISO>` (last 3 kept) before
 * the new bytes are written to a temp file and renamed into place. No network,
 * no model, no telemetry; the record and its .bak siblings are the only files
 * touched. why: docs/mcp-architecture.md §7.
 */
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

Before writing, the record is copied to <file>.bak-<ISO> (the last ${BACKUPS_KEPT} are kept)
and the new version is written through a temp file, so a failed write cannot
leave you with half a record.

The file format and the rules this enforces: docs/agent-access.md
`;

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const FLAGS = ['--metric', '--test', '--value', '--diastolic', '--unit', '--date', '--id', '--expect'] as const;
type Flag = typeof FLAGS[number];

interface Args {
  command: string;
  path: string;
  flags: Partial<Record<Flag, string>>;
}

/** `<command> <file> --flag value …`, with every unknown, dangling or repeated flag refused. */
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

/**
 * A number the user typed, or a refusal naming the flag. Matched against a
 * plain decimal rather than handed to `Number`, which reads '' as 0, '0x10'
 * as 16 and ' ' as 0 — none of them a value anybody typed on purpose, and the
 * first of them lands a zero on a clinical row. A decimal too large for a
 * JavaScript number reads as Infinity, and an `--expect` of Infinity matches
 * every row holding a finite value.
 */
const DECIMAL = /^-?(\d+(\.\d*)?|\.\d+)$/;

function numberFlag(args: Args, flag: Flag): number {
  const raw = args.flags[flag];
  if (raw === undefined) throw new PlanError(`${flag} is required`, 'Run with --help for the options.');
  const value = Number(raw.trim());
  if (!DECIMAL.test(raw.trim()) || !Number.isFinite(value)) throw new PlanError(`${flag} must be a number, not "${raw}"`, 'Try `--value 2.1`.');
  return value;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

type Row = FileMeasurement | FileLabValue;

/** The name a row is filed under — the two array shapes differ by one field. */
function rowName(row: Row): string {
  return 'metricType' in row ? row.metricType : row.metricName;
}

/** The core metric a row holds: a vital, or a core blood-test row (US-66 AC1). */
function coreMetricOf(row: Row): MetricType | undefined {
  return 'metricType' in row || isCoreRow(row) ? (rowName(row) as MetricType) : undefined;
}

/** What stands in for a value no reader can read: the MCP tools' words. */
const UNREADABLE = 'a value this app cannot read';

/**
 * What to echo back. A core value is STORED unrounded — converting 81 mg/dL
 * gives 2.094647… and the app stores the same — but a confirmation line reads
 * as a value, so it is rounded the way the app displays it. A value no reader
 * can read is never echoed (US-65 AC3a), as the MCP tools do: it may be anything.
 */
function shownValue(row: Row, file: RoadmapFile, raw = false): string {
  if (!readableSlotRow(row)) return UNREADABLE;
  const comparator = 'metricType' in row ? effectiveComparator(file.measurements, row) : effectiveComparator(file.labValues, row);
  const metric = coreMetricOf(row);
  if (raw || !metric || !UNIT_DEFS[metric]) return withComparator(String(row.value), comparator);
  // A PSA prints on its side of 4.0, as the app shows it (US-06 AC18).
  return (metric === 'psa' ? formatGradedOrLimit : formatValue)(metric, row.value, 'si', comparator);
}

/** Turn a rejection into the user's next move; a slot clash names the row. */
function refuse(result: Extract<EditResult<Row>, { ok: false }>, path: string, file: RoadmapFile): never {
  const held = result.existing;
  if (result.reason === 'slot-occupied' && held) {
    throw new PlanError(
      result.message,
      `That day holds ${shownValue(held, file, true)} (row ${oneLine(held.id)}, ${oneLine(String(held.recordedAt).slice(0, 10))}). ` +
        `Correct it instead: npx tsx tools/edit-record.ts correct ${path} --id ${oneLine(held.id)} --value <new value>`,
    );
  }
  // US-02 AC16: half a blood pressure is no reading; say how to send both.
  if (result.message === PRESSURE_NEEDS_BOTH) throw new PlanError(result.message, `Nothing was written. ${BOTH_FLAGS}`);
  throw new PlanError(result.message, 'Nothing was written. Run with --help for the options.');
}

/** How a blood pressure is given here: both numbers in one add (US-02 AC16). */
const BOTH_FLAGS = 'Give both numbers: --metric systolic_bp --value <top> --diastolic <bottom>.';

/** What one command did: the new file, the row written, and how to say it. */
interface Change {
  file: RoadmapFile;
  row: Row;
  /** A blood pressure's diastolic, written with its systolic `row`. */
  paired?: Row;
  unit: string;
  /** The row this one corrects, so the echo can show old → new. */
  previous?: Row;
}

function runAdd(args: Args, record: RoadmapFile, now: string): Change {
  const { '--metric': metric, '--test': test, '--unit': unit, '--date': date } = args.flags;
  if (!!metric === !!test) {
    throw new PlanError('Give either --metric (a core metric) or --test (a blood test by name)', 'Run with --help for the list.');
  }
  const value = numberFlag(args, '--value');
  // A command line has no screen of its own: its day follows the record's rule (US-03 AC18).
  const ctx = { now, latestDay: latestDayOnEarth(now) };

  if (metric) {
    const diastolic = args.flags['--diastolic'] === undefined ? undefined : numberFlag(args, '--diastolic');
    if (diastolic !== undefined && metric !== 'systolic_bp') throw new PlanError('--diastolic goes with --metric systolic_bp', BOTH_FLAGS);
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
  // The unit the row was STORED in, which a catalogued test converts into —
  // echoing the flag back would name a unit the record does not hold.
  return { file: result.file, row: result.row, unit: result.row.unit };
}

function runCorrect(args: Args, record: RoadmapFile, now: string): Change {
  const id = args.flags['--id'];
  if (!id) throw new PlanError('correct needs --id', 'Run `npx tsx tools/get-plan.ts <file> --json` to see the row ids.');
  if (args.flags['--date']) throw new PlanError('A correction cannot change the date', 'The new row keeps the original date. Drop --date.');
  const result = correctValue(record, {
    id,
    newValue: numberFlag(args, '--value'),
    unit: args.flags['--unit'],
    // Optional here, required on the hosted server (US-32): a human running
    // this is looking at the file, an agent is not.
    expectedValue: args.flags['--expect'] === undefined ? undefined : numberFlag(args, '--expect'),
    now,
  });
  if (!result.ok) refuse(result, args.path, record);
  const unit = 'metricType' in result.row ? UNIT_DEFS[result.row.metricType as MetricType]?.canonical ?? '' : result.row.unit;
  // The superseded row, read back off the result — its status is now the flip.
  const previous = [...result.file.measurements, ...result.file.labValues].find((r) => r.id === id);
  return { file: result.file, row: result.row, unit, previous };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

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
    // A rule the user broke, or the record refusing to be written — both are
    // theirs to act on, and the storage half is worded once in health-core so
    // the MCP servers say the same thing.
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

// The CLI runs only when this is the script Node was asked to run. Node gives
// import.meta.url as the real path and argv[1] as typed, so both are resolved:
// through a symlinked folder a plain compare never matched (US-32 AC56).
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
