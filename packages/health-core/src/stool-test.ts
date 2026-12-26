import type { StoolTest } from './lab-extraction-parse';
import { isCalendarDay } from './measurement-history';

type Result = 'normal' | 'abnormal';
export type StoolReading =
  | { kind: 'none' }
  | { kind: 'unclear' }
  | { kind: 'clear'; result: Result; day: string | null; printed: string; symptoms: string };

const fit = /\b(?:q?fit|i[- ]?fobt?|immunologischer stuhltest|immunochemischer stuhltest|hemoccult ict|test immunologique fecal|test inmunoquimico fecal|rsosi)\b/;
const stool = /\b(?:fa?ecale?|fa?eces|stool|stuhl|selles|heces|feci)\b|मल/;
const blood = /ha?emoglobin|hamoglobin|hemoglobina|hemoglobine|\bglobin\b|\bf?hb\b|हीमोग्लोबिन/;
const occult = /\b(?:g?fobt?|occult blood|okkultes blut|blut im stuhl|sang occulte|sangre oculta|sangue occulto)\b|मल में गुप्त रक्त/;
const chemistry = /immunochem|inmunoquim|immunchem|immunochim/;
const method = /\bia\b|\bhuman\b|immunoassay|immunochem|immunolog|inmunoquim|inmunolog|immunchem|immunochim|इम्यूनोकेमिकल/;
const otherMethod = /guaiac|guajak|gfobt|ha?emoccult(?! ict)|cologuard|colosense|dna|rna\b|multi[- ]?target|\bnon|\bnot\b|toxin|antigen|virus|giardia|difficile|pylori|calprotectin|\burin|gastric|plasma|serum/;
/** A name holding any word not here is never a clear FIT, so an unknown test, a negated method or a numbered sample is unclear. */
const known = new Set((
  'fit qfit ifobt ifob fobt fob fhb fhh hb f i ia rsosi hemoccult ict insure oc sensor auto poc '
  + 'test tests tst testing quantitative qualitative bowel screening programme program recherche human by for in of the im auf de dans les en nelle '
  + 'fecal faecal fecale faecale feces faeces stool stuhl selles heces feci stuhltest '
  + 'occult blood okkultes blut sang occulte sangre oculta sangue occulto '
  + 'hemoglobin haemoglobin hamoglobin hemoglobina hemoglobine globin '
  + 'immunoassay immunochem immunochemical immunochemistry immunologic immunological immunologique immunologisch immunologischer immunochemisch immunochemischer '
  + 'immunochimique immunochimico inmunoquimico inmunoquimica inmunologico inmunologica '
  + 'मल में गुप्त रक्त हीमोग्लोबिन इम्यूनोकेमिकल').split(' ').map(fold));
const noResult = /pending|insufficient|cancell?ed|not (?:done|tested|performed)|rejected/;

function fold(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/_/g, ' ');
}

/** `unsure` counts as a sample, so it can stop another row's answer but never gives one. */
function identify(row: StoolTest): 'fit' | 'unsure' | 'other' {
  const name = fold(row.name);
  if (otherMethod.test(name)) return 'other';
  if (!name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).every(part => known.has(part))) return 'unsure';
  const mass = /^[mnu]g\/(?:g|ml|l)$/.test(unitKey(row.unit));
  if (fit.test(name) || stool.test(name) && chemistry.test(name)) return 'fit';
  if ((stool.test(name) || /\/gm?\b/i.test(row.unit)) && blood.test(name) && (method.test(name) || mass)) return 'fit';
  if (occult.test(name) && (method.test(name) || /hb\s*\/|ha?emoglobin/i.test(row.unit))) return 'fit';
  return 'unsure';
}

function word(cell: string): Result | undefined {
  const text = fold(cell);
  if (/^(?:negativ[ae]?|negatif|negativo|neg|normal|not detected|none detected|non detectee?|no detectad[oa]|nicht nachweisbar|नकारात्मक)$/.test(text)) return 'normal';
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
    .replace(/(?:of)?(?:stool|fa?eces|stuhl|selles|heces|feci|buffer)$/, '').replace(/\/gm$/, '/g');
}

const bandWord = '(normal|negative|borderline|indeterminate|equivocal|high|elevated|raised|positive|abnormal)';
const labelBefore = new RegExp(`^${bandWord}\\b\\s*[:=]?\\s*`, 'i');
const labelAfter = new RegExp(`\\s*(?:\\(${bandWord}\\)|\\b${bandWord})$`, 'i');

function splitBand(band: string) {
  const found = band.match(labelBefore) ?? band.match(labelAfter);
  return found ? { label: (found[1] ?? found[2]).toLowerCase(), range: band.replace(found[0], '').trim() } : { label: '', range: band };
}

/** Unlabelled bands that climb from zero with no gap back: "<50; 50-75; >75". */
function climbs(ranges: string[]) {
  const last = ranges.length - 1;
  const shaped = ranges.every((range, i) => (i === 0 ? /^(?:<=?|≤|0\s*[–-])\s*[\d.,]+/ : i === last ? /^(?:>=?|≥)\s*[\d.,]+/ : /^[\d.,]+\s*[–-]\s*[\d.,]+/).test(range));
  const limits = ranges.flatMap(range => range.match(/\d+(?:[.,]\d+)?/g) ?? []).map(decimal);
  return shaped && limits.every((limit, i) => !i || limit >= limits[i - 1]);
}

/** One plain range, the band the lab itself labels normal or negative, or the lowest of unlabelled climbing bands. */
function normalRange(range: string) {
  const bands = range.split(/[;\n|]/).map(band => band.trim()).filter(Boolean).map(splitBand);
  if (bands.every(band => !band.label)) return bands.length === 1 || climbs(bands.map(band => band.range)) ? bands[0]?.range : undefined;
  if (!bands.every(band => band.label)) return;
  const normal = bands.filter(band => /^(?:normal|negative)$/.test(band.label));
  return normal.length === 1 ? normal[0].range : undefined;
}

function numeric(row: StoolTest, flag: Result | undefined): Result | undefined {
  const unit = unitKey(row.unit);
  if (!/^[mnu]g\/(?:g|ml|l)$/.test(unit)) return;
  const bounds = normalRange(row.range)?.replace(/^[([](.*)[)\]]$/, '$1').match(/^(?:(?:<=?|≤)\s*|([\d.,]+)\s*(?:[–-]|to)\s*)?([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  const reading = row.result.replace(/^<=/, '≤').match(/^([<>≤]?)\s*([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  if (!bounds || !reading) return;
  if ([bounds[3], reading[3]].some(printed => printed && unitKey(printed) !== unit)) return;
  const low = bounds[1] ? decimal(bounds[1]) : -Infinity;
  const high = decimal(bounds[2]);
  const value = decimal(reading[2]);
  if (!(low < high && (value > low || low === 0 && value === 0) && high > 0)) return;
  if (reading[1] === '<' && value === high && low <= 0 && flag !== 'abnormal') return 'normal';
  if (value >= high) return !/[<≤]/.test(reading[1]) && flag === 'abnormal' ? flag : undefined;
  if (reading[1] === '>' || flag === 'abnormal') return;
  if (reading[1] && low > 0) return;
  return 'normal';
}

function verdict(row: StoolTest) {
  const result = word(row.result);
  const high = /^(?:h|high|a)$/i.test(row.flag);
  const flag = high ? 'abnormal' : /^n$/i.test(row.flag) ? 'normal' : word(row.flag);
  if (row.flag && !flag) return;
  if (!row.result) return high || /^n(?:ormal)?$/i.test(row.flag) ? undefined : flag;
  if (result) return flag && result !== flag ? undefined : result;
  return numeric(row, flag);
}

export function readStoolTest(rows: readonly StoolTest[] = []): StoolReading {
  const current = rows.filter(row => !row.previous);
  const kinds = current.map(identify);
  const done = current.filter((row, i) => kinds[i] !== 'other' && !noResult.test(fold(row.result + ' ' + row.flag)));
  if (!done.length) return { kind: 'none' };
  const [row] = current;
  if (current.length !== 1 || row.previous === null || kinds[0] !== 'fit') return { kind: 'unclear' };
  const result = verdict(row);
  if (!result) return { kind: 'unclear' };
  return {
    kind: 'clear', result, day: isCalendarDay(row.day) ? row.day : null,
    printed: [row.result, row.result.includes(row.unit) ? '' : row.unit, row.flag].filter(Boolean).join(' '), symptoms: row.symptoms,
  };
}
