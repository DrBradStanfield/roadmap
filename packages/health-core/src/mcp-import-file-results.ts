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

const describeName = (resolved: ResolvedName): string => (resolved?.kind === 'core' ? resolved.metric : resolved?.kind === 'lab' ? resolved.key : 'nothing this record knows');

export const ASK_NOT_RESEND = 'Ask the user to check the report; never re-send it in another unit.';

export function fileResultsBundle(request: FileResultsSource, file: RoadmapFile, ctx: EditContext): ImportBundle | ImportRefusal {
  const name = oneLine(request.sourceFileName).slice(0, MAX_FILE_NAME_LENGTH);
  const { classification } = request;
  const isLab = classification === 'lab_report';
  if (isLab && !request.collectedOn) {
    return { refusal: 'A lab report needs collectedOn: the date the sample was taken, YYYY-MM-DD. If the report prints none, ask the user — never guess. Nothing was read.' };
  }
  // Downstream advice would point to fileDates, which this tool does not accept.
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
    const printed = resolveName(labNameForUnit(printedName, unit));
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
      // Blood pressure halves are judged together by prepareImport.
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
      const { valueSI: canonical, system } = reportedToCanonical(metric, row.value, unit)!;
      // A unit swap can pass every range check on a metric with a zero floor.
      const swapped = askUnit(metric, { valueSI: canonical, system });
      const other = system === 'si' ? def.label.conventional : def.label.si;
      const reads = canonical < (UNIT_SWAP_FLOORS[metric] ?? -Infinity) ? `is ${canonical.toFixed(2)} ${def.label.si}, below any usual result` : `is below any usual result in ${unit}`;
      values.push({
        metric, valueSI: canonical, displayValue: row.value, displayUnit: unit, displaySystem: system,
        confidence: swapped ? 'low' : 'high',
        ...(swapped ? { question: `${row.value} ${unit} ${reads}; was the printed unit ${other}?` } : null),
        printedName, recordedAt: day, ...comparatorOf(row),
      });
    } else {
      const entry = printed?.kind === 'lab' ? printed.entry : undefined;
      // Keep printedName through dry run, candidate and commit. It decides conversion.
      // BUN and urea share a slot, but only BUN converts from mg/dL here.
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
