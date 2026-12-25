import type { StoolTest } from './lab-extraction-parse';
import { isCalendarDay } from './measurement-history';

type Result = 'normal' | 'abnormal';
export type StoolReading =
  | { kind: 'none' }
  | { kind: 'unclear' }
  | { kind: 'clear'; result: Result; day: string | null; printed: string; symptoms: string };

const fit = /\b(?:q?fit|i[- ]?fobt|fa?ecal (?:immunochemical|ha?emoglobin|globin|hb)|hemoglobina fecal|hemoglobine fecale|hamoglobin im stuhl|test immunologique fecal|immunologischer stuhltest|immunochemischer stuhltest|fecal immunoassay)\b/;
const occult = /\b(?:fobt|occult blood|blut im stuhl|sang occulte|sangre oculta)\b|मल में गुप्त रक्त/;
const method = /\bia\b|immunoassay|immunochem|immunolog|inmunoquim|inmunolog|immunchem|इम्यूनोकेमिकल/;
const excluded = /guaiac|guajak|gfobt|ha?emoccult|cologuard|mt[ -]?sdna|stool dna|pending|insufficient|cancelled|canceled/;

function fold(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function identify(row: StoolTest) {
  const name = fold(row.name);
  if (/\b(?:urine|urinary|gastric)\b/.test(name) || row.previous || excluded.test(fold([name, row.result, row.flag].join(' ')))) return;
  if (fit.test(name) || /मल में हीमोग्लोबिन/.test(name)) return 'fit';
  if (!occult.test(name)) return;
  return method.test(name) || /hb\s*\/|ha?emoglobin/i.test(row.unit) ? 'fit' : 'unclear';
}

function word(cell: string): Result | undefined {
  const text = fold(cell);
  if (/^(?:negativ[ae]?|negatif|negativo|neg|normal|not detected|none detected|non detecte|no detectado|nicht nachweisbar|नकारात्मक)$/.test(text)) return 'normal';
  if (/^(?:positiv[ae]?|positif|positivo|pos|detected|abnormal|anormal|सकारात्मक)$/.test(text)) return 'abnormal';
  return undefined;
}

function decimal(text: string) {
  if (!/^\d+(?:[.,]\d+)?$/.test(text) || /^[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return NaN;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : NaN;
}

function unitKey(unit: string) {
  return unit.toLowerCase().replace(/[µμ]/g, 'u').replace(/\s/g, '').replace(/^mcg/, 'ug').replace(/^([mnu]g)hb/, '$1')
    .replace(/(?:stool|fa?eces)$/, '');
}

const label = /^(normal|negative|borderline|high|positive|abnormal)\b\s*[:=]?\s*/i;
/** One plain range, or the band the lab itself labels normal or negative. */
function normalRange(range: string) {
  const bands = range.split(/[;\n|]/).map(band => band.trim()).filter(Boolean);
  if (bands.length === 1 && !label.test(bands[0])) return bands[0];
  if (!bands.every(band => label.test(band))) return;
  const normal = bands.filter(band => /^(?:normal|negative)/i.test(band));
  return normal.length === 1 ? normal[0].replace(label, '') : undefined;
}

function numeric(row: StoolTest, flag: Result | undefined): Result | undefined {
  const unit = unitKey(row.unit);
  if (!/^[mnu]g\/(?:g|ml|l)$/.test(unit)) return;
  const bounds = normalRange(row.range)?.match(/^(?:(?:<=?|≤)\s*|([\d.,]+)\s*[–-]\s*)?([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  const reading = row.result.match(/^([<>]?)\s*([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  if (!bounds || !reading) return;
  if ([bounds[3], reading[3]].some(printed => printed && unitKey(printed) !== unit)) return;
  const low = bounds[1] ? decimal(bounds[1]) : -Infinity;
  const high = decimal(bounds[2]);
  const value = decimal(reading[2]);
  if (!(low < high && (value > low || low === 0 && value === 0) && high > 0)) return;
  if (value >= high) return reading[1] !== '<' && flag === 'abnormal' ? flag : undefined;
  if (reading[1] === '>' || flag === 'abnormal') return;
  if (reading[1] === '<' && low > 0) return;
  return 'normal';
}

function verdict(row: StoolTest) {
  const result = word(row.result);
  const high = /^(?:h|high|a)$/i.test(row.flag);
  const flag = high ? 'abnormal' : /^n$/i.test(row.flag) ? 'normal' : word(row.flag);
  if (row.flag && !flag) return;
  if (!row.result) return high ? undefined : flag;
  if (result) return flag && result !== flag ? undefined : result;
  return numeric(row, flag);
}

export function readStoolTest(rows: readonly StoolTest[] = []): StoolReading {
  const current = rows.filter(identify);
  if (!current.length) return { kind: 'none' };
  const [row] = current;
  if (current.length !== 1 || row.previous === null || identify(row) !== 'fit') return { kind: 'unclear' };
  const result = verdict(row);
  if (!result) return { kind: 'unclear' };
  return {
    kind: 'clear', result, day: isCalendarDay(row.day) ? row.day : null,
    printed: [row.result, row.result.includes(row.unit) ? '' : row.unit, row.flag].filter(Boolean).join(' '), symptoms: row.symptoms,
  };
}
