import { distinctLabRows } from './distinct-lab-rows';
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
const labelBefore = new RegExp(`^(?:\\(${bandWord}\\)|${bandWord}\\b)\\s*[:=]?\\s*`, 'i');
const labelAfter = new RegExp(`\\s*(?:[([]${bandWord}[)\\]]|(?:[:=–-]\\s*|\\b)${bandWord})$`, 'i');

function readBand(text: string, unit: string) {
  const found = text.match(labelBefore) ?? text.match(labelAfter);
  const range = (found ? text.replace(found[0], '') : text).trim().replace(/^[([](.*)[)\]]$/, '$1');
  const above = range.replace(/^(?:over|above)\b/i, '>').replace(/^([\d.,]+)\s*(?:\+|(?:or|and) (?:more|above|over|higher))$/i, '> $1')
    .match(/^(?:>=?|≥)\s*([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  const within = range.match(/^(?:(?:<=?|≤)\s*|([\d.,]+)\s*(?:[–-]|to)\s*)?([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  const printed = above ? above[2] : within?.[3];
  if (printed && unitKey(printed) !== unit) return;
  let low: number, high: number;
  if (above?.[1]) {
    low = decimal(above[1]);
    high = Infinity;
  } else if (within?.[2]) {
    low = within[1] ? decimal(within[1]) : -Infinity;
    high = decimal(within[2]);
  } else return;
  if (!(low < high && high > 0)) return;
  return { label: found?.slice(1).find(Boolean)?.toLowerCase(), low, high };
}

/** The band the lab calls normal. It is the bottom band: it has a top and no floor above zero. */
function normalBand(range: string, unit: string, flag: Result | undefined) {
  const bands = range.split(/[;\n|]/).filter(band => band.trim()).map(band => readBand(band.trim(), unit));
  const labelled = bands.filter(band => band?.label);
  if (labelled.length && labelled.length < bands.length || bands.length > 1 && !labelled.length && flag !== 'normal') return;
  const normal = labelled.length ? labelled.filter(band => /^(?:normal|negative)$/.test(band!.label!)) : bands.slice(0, 1);
  const [band] = normal;
  if (normal.length !== 1 || !band || band.low > 0 || band.high === Infinity || !bands.every(other => other && (other === band || other.low >= band.high))) return;
  return band;
}

function numeric(row: StoolTest, flag: Result | undefined): Result | undefined {
  const unit = unitKey(row.unit);
  if (!/^[mnu]g\/(?:g|ml|l)$/.test(unit)) return;
  const band = normalBand(row.range, unit, flag);
  const reading = row.result.replace(/^<=/, '≤').match(/^([<>≤]?)\s*([\d.,]+)\s*([a-zA-Zµμ].*)?$/);
  if (!band || !reading?.[2] || reading[1] === undefined || reading[3] && unitKey(reading[3]) !== unit) return;
  const { high } = band;
  const value = decimal(reading[2]);
  if (!(value >= 0)) return;
  if (reading[1] === '<' && value === high && flag !== 'abnormal') return 'normal';
  if (value >= high) return !/[<≤]/.test(reading[1]) && flag === 'abnormal' ? flag : undefined;
  if (reading[1] === '>' || flag === 'abnormal') return;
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

/** Labs print the same advice on every report ("If you have ongoing symptoms, see your doctor"). It is not why this test was ordered.
 *  Only a sentence that opens by addressing the reader goes: a referrer's note ("Bleeding, refer if symptoms persist") must stay. */
const advice = /^\s*if you\b/i;
const orderedFor = (symptoms: string) => (symptoms.match(/[^.;\n]+[.;]*/g) ?? []).filter(part => !advice.test(part)).join('').trim();

export function readStoolTest(rows: readonly StoolTest[] = []): StoolReading {
  const current = distinctLabRows(rows.filter(row => !row.previous), [
    'name', 'result', 'unit', 'flag', 'range', 'day', 'symptoms', 'previous',
  ]);
  const kinds = current.map(identify);
  const done = current.filter((row, i) => kinds[i] !== 'other' && !noResult.test(fold(row.result + ' ' + row.flag)));
  if (!done.length) return { kind: 'none' };
  const [row] = current;
  if (current.length !== 1 || !row || row.previous === null || kinds[0] !== 'fit') return { kind: 'unclear' };
  const result = verdict(row);
  if (!result) return { kind: 'unclear' };
  return {
    kind: 'clear', result, day: isCalendarDay(row.day) ? row.day : null,
    printed: [row.result, row.result.includes(row.unit) ? '' : row.unit, row.flag].filter(Boolean).join(' '), symptoms: orderedFor(row.symptoms),
  };
}
