/**
 * `file_results` (US-36): the rows the assistant read, checked the way the
 * record would check them and shaped as one `ExtractedFile`, so the rest of
 * the import pipeline runs on them unchanged. Split out of mcp-import.ts (file budget).
 */
import { displayLabUnit, labNameForUnit } from './lab-catalog';
import {
  type AdditionalLabValue,
  type ExtractedValue,
  MAX_FILE_NAME_LENGTH,
  MAX_NAME_LENGTH,
  resolveName,
  type ResolvedName,
  type UnifiedExtractionResult,
  VALID_METRICS,
} from './lab-extraction';
import { oneLine } from './plan';
import {
  appendLabValue,
  appendMeasurement,
  type EditContext,
  resolveRecordedAt,
} from './record-edits';
import { isPairRefusal } from './pressure-halves';
import type { RoadmapFile } from './roadmap-file';
import { UNIT_DEFS, type MetricType } from './units';
import { formatRange, getDisplayRange } from './units-display';
import { askUnit, reportedToCanonical, UNIT_SWAP_FLOORS } from './units-reported';
import { comparatorOf } from './lab-limits';
import { isAlreadyImported } from './import-documents';
import { documentKey } from './document-rows';
import type { FileResultsSource } from './mcp-tool-contract';
import type { ImportBundle, ImportRefusal } from './mcp-import';

// ---------------------------------------------------------------------------
// file_results — the assistant read the file; the server checks every row (US-36)
// ---------------------------------------------------------------------------

const describeName = (resolved: ResolvedName): string => (resolved?.kind === 'core' ? resolved.metric : resolved?.kind === 'lab' ? resolved.key : 'nothing this record knows');

/** A lab value past its plausible range (US-21 AC26) is the person's to check, never the agent's to re-unit. */
export const ASK_NOT_RESEND = 'Ask the user to check the report; never re-send it in another unit.';

/**
 * The rows the assistant read, checked the way `add_measurement` and
 * `add_lab_values` would check them and shaped as one `ExtractedFile`, so the
 * slotting, the receipt and the commit are `import_documents`' own code
 * (AC5). Every refusal is one `unrecognized` line naming the row, the reason
 * and the way round it (AC2); the call itself is refused only when it read
 * nothing it could file. Pure: no clock, no I/O.
 *
 * Per row, in order (AC3, AC4): the printed name is resolved and must agree
 * with the claimed `metric`; a core row's unit must be one the metric is
 * measured in and is converted; the day is resolved; the real append is dry
 * run; a canonical value under the metric's display floor is offered with a
 * question, because a unit swap on a floor-0 metric passes every range.
 */
export function fileResultsBundle(request: FileResultsSource, file: RoadmapFile, ctx: EditContext): ImportBundle | ImportRefusal {
  const name = oneLine(request.sourceFileName).slice(0, MAX_FILE_NAME_LENGTH);
  const { classification } = request;
  const isLab = classification === 'lab_report';
  if (isLab && !request.collectedOn) {
    return { refusal: 'A lab report needs collectedOn: the date the sample was taken, YYYY-MM-DD. If the report prints none, ask the user — never guess. Nothing was read.' };
  }
  // The file's own day is the call's to get right: refused here in its own name, or the file would fail
  // downstream with the folder route's `fileDates` advice, an argument this tool has not got.
  const collected = isLab ? resolveRecordedAt(request.collectedOn, ctx) : null;
  if (collected !== null && typeof collected !== 'string') {
    return { refusal: `collectedOn: ${oneLine(collected.message)}. Ask the user for the date the sample was taken, then re-send. Nothing was read.` };
  }
  if (isLab && !request.values?.length && !request.document) {
    return { refusal: 'The file was read as a lab report but no value was sent. Read every line of results on every page and send each one, or tell the user what the file was. Nothing was written.' };
  }
  if (!isLab && !request.document) {
    return { refusal: `A ${classification.replace(/_/g, ' ')} is filed from its document block: send title, type and date (null if none is printed). Nothing was written.` };
  }
  const contentHash = request.document?.sha256 ? documentKey(request.document.sha256) : '';
  const date = isLab ? request.collectedOn! : request.document?.date ?? null;
  if (isAlreadyImported(file, name, contentHash, date)) return { route: 'assistant', files: [{ name, contentHash, status: 'already_imported', date }], remaining: [] };

  const values: ExtractedValue[] = [];
  const additionalValues: AdditionalLabValue[] = [];
  const unrecognized: string[] = [];
  for (const row of request.values ?? []) {
    const printedName = oneLine(row.printedName).slice(0, MAX_NAME_LENGTH);
    const unit = oneLine(row.unit).slice(0, MAX_NAME_LENGTH);
    const line = `${printedName} ${row.value} ${unit}`;
    const refuse = (reason: string) => unrecognized.push(`${line}: ${reason}`);
    const claimedIsCore = VALID_METRICS.includes(row.metric as MetricType);
    if (claimedIsCore && row.printedName.trim() === row.metric) {
      refuse(`printedName is the name as the report prints it, not the key ${row.metric}. Re-send with the printed name.`);
      continue;
    }
    const printed = resolveName(labNameForUnit(printedName, unit)); // both names routed by unit (US-21 AC28)
    const claimed: ResolvedName = claimedIsCore ? { kind: 'core', metric: row.metric as MetricType } : resolveName(labNameForUnit(row.metric, unit));
    if (claimed?.kind === 'core') {
      if (!printed) {
        refuse(`printed name ${printedName} is not a name this record knows for ${claimed.metric}. If the report really calls ${claimed.metric} that, tell the user and add it with add_measurement.`);
        continue;
      }
      if (printed.kind !== 'core' || printed.metric !== claimed.metric) {
        refuse(`printed name ${printedName} is ${describeName(printed)}, not ${claimed.metric}. Re-send it as ${describeName(printed)}.`);
        continue;
      }
    } else if (printed?.kind === 'core') {
      refuse(`printed name ${printedName} is the core metric ${printed.metric}. Re-send it with metric ${printed.metric}.`);
      continue;
    } else if (printed && claimed && printed.key !== claimed.key) {
      refuse(`printed name ${printedName} is ${printed.key}, not ${claimed.key}. Re-send it as ${printed.key}.`);
      continue;
    }

    const own = row.recordedAt ?? request.collectedOn;
    const day = own ? resolveRecordedAt(own, ctx) : { ok: false as const, message: 'no date: a value needs the day it was measured' };
    if (typeof day !== 'string') {
      refuse(`${oneLine(day.message)}. Ask the user for the date, then re-send.`);
      continue;
    }

    if (claimed?.kind === 'core') {
      const metric = claimed.metric;
      const def = UNIT_DEFS[metric];
      // The real append, dry run under the printed unit: it refuses an unknown
      // unit, an out-of-range number and a bad day in the record's own words.
      // A blood pressure half is judged with its pair by prepareImport (US-02 AC8).
      const check = appendMeasurement(file, { metricType: metric, value: row.value, unit, recordedAt: day, now: ctx.now, latestDay: ctx.latestDay });
      if (!check.ok && check.reason !== 'slot-occupied' && !isPairRefusal(check.message)) {
        const si = getDisplayRange(metric, 'si');
        const conv = getDisplayRange(metric, 'conventional');
        refuse(check.reason === 'unknown-unit'
          ? `${oneLine(check.message)}. Check the unit column; if the report really prints that, tell the user and do not file it.`
          : check.reason === 'out-of-range'
            ? `${oneLine(check.message)} (${formatRange(si, def.label.si)}; ${formatRange(conv, def.label.conventional)}). Check the unit; if the report really says that, tell the user and do not file it.`
            : `${oneLine(check.message)}.`);
        continue;
      }
      // Non-null: the dry run just accepted this unit.
      const { valueSI: canonical, system } = reportedToCanonical(metric, row.value, unit)!;
      const swapped = askUnit(metric, { valueSI: canonical, system });
      const other = system === 'si' ? def.label.conventional : def.label.si;
      // Under a floor the converted number says why; in the SI band (US-36 AC4a) it is the printed one.
      const reads = canonical < (UNIT_SWAP_FLOORS[metric] ?? -Infinity) ? `is ${canonical.toFixed(2)} ${def.label.si}, below any usual result` : `is below any usual result in ${unit}`;
      values.push({
        metric, valueSI: canonical, displayValue: row.value, displayUnit: unit, displaySystem: system,
        confidence: swapped ? 'low' : 'high',
        ...(swapped ? { question: `${row.value} ${unit} ${reads}; was the printed unit ${other}?` } : null),
        printedName, recordedAt: day, ...comparatorOf(row),
      });
    } else {
      const entry = printed?.kind === 'lab' ? printed.entry : undefined;
      // The PRINTED name all the way through — the dry run, the row, the
      // candidate and the commit. It is what decides a conversion ("BUN" in
      // mg/dL converts, the bare molecule name does not), and the slot it
      // lands in is the same either way: `labSlotKey` folds both to `urea`.
      const check = appendLabValue(file, {
        metricName: printedName, value: row.value, unit, referenceLow: row.referenceLow, referenceHigh: row.referenceHigh,
        recordedAt: day, now: ctx.now, latestDay: ctx.latestDay,
      });
      if (!check.ok && check.reason !== 'slot-occupied') {
        refuse(`${oneLine(check.message)}.${check.bound ? ` ${ASK_NOT_RESEND}` : ''}`);
        continue;
      }
      additionalValues.push({
        name: printedName, value: row.value, unit: displayLabUnit(unit, entry),
        referenceLow: row.referenceLow ?? null, referenceHigh: row.referenceHigh ?? null, printedName, recordedAt: day, ...comparatorOf(row),
      });
    }
  }

  const document = request.document;
  const result: UnifiedExtractionResult = {
    classification,
    reportDate: isLab ? request.collectedOn! : null,
    values, additionalValues, unrecognized,
    document: isLab || !document ? null : { classification, title: document.title, documentDate: document.date, contentMarkdown: '', ...(document.summary ? { summary: document.summary } : null), metadata: {} },
  };
  return { route: 'assistant', files: [{ name, contentHash, status: 'extracted', result }], remaining: [], checked: true };
}
