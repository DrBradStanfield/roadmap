import { describe, expect, it } from 'vitest';
import type { StoolTest } from './lab-extraction-parse';
import { readStoolTest } from './stool-test';

const sample: StoolTest = {
  name: 'FIT', result: 'Negative', flag: '', unit: '', range: '',
  previous: false, day: '2026-10-05', symptoms: '',
};
const measured = { ...sample, result: '7', unit: 'µg Hb/g', range: '<50' };
const cases: [string, Partial<StoolTest>, string][] = [
  ['US', { name: 'Fecal immunochemical test', result: 'Not detected' }, 'normal'],
  ['UK', { ...measured, name: 'Faecal haemoglobin', result: '<10', range: '< 50 µg Hb/g' }, 'normal'],
  ['Australia', { name: 'iFOBT', result: 'Positive' }, 'abnormal'],
  ['New Zealand', { name: 'Faecal immunochemical test' }, 'normal'],
  ['Canada', { name: 'Recherche de sang occulte immunologique', result: 'Négatif' }, 'normal'],
  ['Ireland', { ...measured, name: 'FIT', flag: 'H', result: '55' }, 'abnormal'],
  ['Germany', { ...measured, name: 'Hämoglobin im Stuhl', result: '4,5', range: '0 – 10,5' }, 'normal'],
  ['Spain', { name: 'Sangre oculta en heces (inmunoquímico)', result: 'Positivo' }, 'abnormal'],
  ['France', { name: 'Test immunologique fécal', result: 'Non détecté' }, 'normal'],
  ['India', { name: 'मल में गुप्त रक्त (FIT)', result: 'नकारात्मक' }, 'normal'],
  ['immunochemical FOBT', { name: 'FOBT (immunochemical)' }, 'normal'],
  ['Hb unit', { ...measured, name: 'Occult blood' }, 'normal'],
  ['words', { result: 'Abnormal' }, 'abnormal'],
  ['flag alone', { result: '', flag: 'positive' }, 'abnormal'],
  ['negative flag', { result: '', flag: 'Negative' }, 'normal'],
  ['equal and flagged', { ...measured, result: '50', flag: 'Abnormal' }, 'abnormal'],
  ['above and flagged', { ...measured, result: '>51', flag: 'High' }, 'abnormal'],
  ['unit repeated in both cells', { ...measured, result: '7 µg Hb/g', range: '<50 µg Hb/g' }, 'normal'],
  ['zero with an upper limit', { ...measured, result: '0', unit: 'ng Hb/mL', range: '< 50' }, 'normal'],
  ['zero in a range from zero', { ...measured, result: '0', range: '0-50' }, 'normal'],
  ['lab flag Normal', { ...measured, flag: 'Normal' }, 'normal'],
  ['lab flag N', { ...measured, flag: 'N' }, 'normal'],
  ['capital units', { ...measured, unit: 'NG/ML', range: '<= 50 ng/mL' }, 'normal'],
  ['mcg and stool', { ...measured, unit: 'mcg Hb/g stool', range: '<50 µg/g' }, 'normal'],
  ['labelled bands', { ...measured, range: 'Normal: <50; Borderline: 50-100; High: >100' }, 'normal'],
  ['high in labelled bands', { ...measured, result: '120', flag: 'High', range: 'Normal: <50\nHigh: >100' }, 'abnormal'],
  ['labels in brackets after each band', { ...measured, range: '< 50 (Normal); 50 - 75 (Borderline); > 75 (High)' }, 'normal'],
  ['labels after each band', { ...measured, range: '< 50 Normal; 50 - 75 Borderline; > 75 High' }, 'normal'],
  ['labels after units', { ...measured, range: '< 50 µg/g Normal; > 50 µg/g High' }, 'normal'],
  ['bands with no labels and a lab flag', { ...measured, flag: 'Normal', range: '< 50; 50 - 75; > 75' }, 'normal'],
  ['bands from zero with a lab flag', { ...measured, flag: 'N', range: '0 - 10; 10 - 50; >= 50' }, 'normal'],
  ['high above labelled bands', { ...measured, result: '90', flag: 'High', range: '< 50 (Normal); 50 - 75 (Borderline); > 75 (High)' }, 'abnormal'],
  ['a label after a colon', { ...measured, range: '<50: Normal; >50: High' }, 'normal'],
  ['a label after a dash', { ...measured, range: '<50 - Normal; >=50 - Abnormal' }, 'normal'],
  ['a label in square brackets', { ...measured, range: '<50 [Normal]; >=50 [High]' }, 'normal'],
  ['a bracketed label first', { ...measured, range: '(Normal) < 50; (High) >= 50' }, 'normal'],
  ['one unit on each band', { ...measured, range: '<50 µg/g Normal; 50 to 75 µg/g Borderline; >75 mcg/g High' }, 'normal'],
  ['a top band in words', { ...measured, range: 'Normal: <50; Abnormal: 50 or more' }, 'normal'],
  ['a top band with a plus', { ...measured, range: 'Normal: 0-50; High: 51+' }, 'normal'],
  ['a top band over a limit', { ...measured, range: 'Normal: <50; High: over 50' }, 'normal'],
  ['short lab name', { ...measured, name: 'FIT-Faecal Immunochem tst' }, 'normal'],
  ['short name in brackets', { name: 'FIT (Faecal Immunochem test)' }, 'normal'],
  ['US immunoassay name', { name: 'OCCULT BLOOD, FECAL, IA' }, 'normal'],
  ['US globin name', { name: 'Fecal Globin by Immunochemistry', result: 'Detected' }, 'abnormal'],
  ['UK less than its limit', { ...measured, result: '<10', range: '<10' }, 'normal'],
  ['UK less than a range top', { ...measured, result: '<10', range: '(0 to 10)' }, 'normal'],
  ['square brackets', { ...measured, range: '[0-10]' }, 'normal'],
  ['iFOB', { name: 'iFOB' }, 'normal'],
  ['FOB with method', { name: 'FOB (immunochemical)' }, 'normal'],
  ['name order', { ...measured, name: 'Haemoglobin, faeces' }, 'normal'],
  ['stool haemoglobin', { ...measured, name: 'Stool haemoglobin' }, 'normal'],
  ['Quebec', { name: 'RSOSi', result: 'Négatif' }, 'normal'],
  ['German occult', { name: 'Okkultes Blut (immunologisch)', result: 'negativ' }, 'normal'],
  ['Spanish FIT', { name: 'Test inmunoquímico fecal', result: 'Negativo' }, 'normal'],
  ['US buffer', { ...measured, result: '12', unit: 'ng/mL buffer', range: '<100 ng/mL buffer' }, 'normal'],
  ['German unit', { ...measured, name: 'Hämoglobin im Stuhl', unit: 'µg/g Stuhl', range: '<10 µg/g Stuhl' }, 'normal'],
  ['of faeces', { ...measured, unit: 'µg Hb/g of faeces' }, 'normal'],
  ['at most', { ...measured, result: '≤ 5', range: '< 10' }, 'normal'],
  ['raised band', { ...measured, range: 'Normal: <10; Raised: >=10' }, 'normal'],
  ['Hemoccult ICT', { name: 'Hemoccult ICT' }, 'normal'],
  ['f-Hb', { ...measured, name: 'f-Hb' }, 'normal'],
  ['Italian', { name: 'Sangue occulto nelle feci (immunochimico)', result: 'Negativo' }, 'normal'],
  ['feminine words', { name: 'Hémoglobine fécale (immunologique)', result: 'Non détectée' }, 'normal'],
  ['Fecal Immunochemical Test (FIT)', { name: 'Fecal Immunochemical Test (FIT)' }, 'normal'],
  ['FIT, STOOL', { name: 'FIT, STOOL' }, 'normal'],
  ['POC FIT', { name: 'POC FIT' }, 'normal'],
  ['InSure FIT', { name: 'InSure FIT' }, 'normal'],
  ['OC-Sensor FIT', { name: 'OC-Sensor FIT' }, 'normal'],
  ['Occult Blood, Fecal, Immunoassay', { name: 'Occult Blood, Fecal, Immunoassay' }, 'normal'],
  ['Quantitative faecal immunochemical test (qFIT)', { name: 'Quantitative faecal immunochemical test (qFIT)' }, 'normal'],
  ['Faecal Human Haemoglobin (FHH)', { name: 'Faecal Human Haemoglobin (FHH)' }, 'normal'],
  ['Bowel screening FIT', { name: 'Bowel screening FIT' }, 'normal'],
  ['Okkultes Blut im Stuhl (iFOBT)', { name: 'Okkultes Blut im Stuhl (iFOBT)' }, 'normal'],
  ['Recherche de sang occulte dans les selles (RSOSi)', { name: 'Recherche de sang occulte dans les selles (RSOSi)' }, 'normal'],
  ['Faecal Hb by mass', { ...measured, name: 'Faecal Hb' }, 'normal'],
  ['Spanish by mass', { ...measured, name: 'Hemoglobina en heces', unit: 'ng/mL' }, 'normal'],
  ['qFIT', { name: 'qFIT', result: 'Neg' }, 'normal'],
  ['decimal', { ...measured, result: '2.5', range: '50' }, 'normal'],
];

describe('US-13 AC29 invented FIT cells', () => {
  it.each(cases)('%s', (_, row, result) => {
    expect(readStoolTest([{ ...sample, ...row }])).toMatchObject({ kind: 'clear', result });
  });

  it.each(['FOBT', 'Occult blood', 'Sang occulte'])('unconfirmed method %s', name => {
    expect(readStoolTest([{ ...sample, name }])).toEqual({ kind: 'unclear' });
  });

  it.each(['guaiac FOBT', 'Cologuard FIT', 'FIT mt-sDNA', 'urine occult blood', 'gFOBT',
    'FIT-DNA', 'sDNA-FIT', 'Stool-based DNA with FIT', 'Multitarget stool RNA + FIT', 'FOBT (non-immunochemical)', 'FOBT (nonimmunochemical)',
    'FOBT, not immunoassay', 'ColoSense mt-sRNA FIT', 'C. difficile toxin, stool, immunoassay', 'Giardia antigen, stool, immunoassay',
    'Rotavirus, faeces, immunochemical', 'Plasma free Hb'])('ignores %s', name => {
    expect(readStoolTest([{ ...sample, name }])).toEqual({ kind: 'none' });
  });

  it.each(['Pending', 'Insufficient sample', 'Cancelled'])('ignores %s', result => {
    expect(readStoolTest([{ ...sample, result }])).toEqual({ kind: 'none' });
  });

  it.each(['Hemoglobin, stool', 'Hemoglobin.gastrointestinal [Presence] in Stool', 'Stool hemoglobin (guiac)', 'Hemoglobin, stool, peroxidase method', 'Apt test, stool (fetal hemoglobin)', 'Stool lactoferrin, immunochemical', 'Faecal elastase (immunochemical)', 'Cryptosporidium, stool, immunochemical', 'Faecal haemoglobin-haptoglobin complex', 'FIT + M2-PK', 'FIT with lactoferrin', 'Okkultes Blut (nicht immunologisch)', 'Sangre oculta en heces (no inmunoquimico)', 'FOBT (other than immunochemical)', 'Occult blood, vomitus, IA', 'FIT (symptomatic)', 'FIT specimen 2', 'Occult blood x3 immunoassay', 'FIT internal control', 'Fit for work', 'Hémoglobine fécale'])('never clears a name it does not fully know: %s', name => {
    expect(readStoolTest([{ ...sample, name }])).toEqual({ kind: 'unclear' });
  });

  const traps: Partial<StoolTest>[] = [
    { result: '30', range: '10-50' }, { result: '100', range: '10 - 149' }, { result: '30', range: 'Normal: 10-50; High: >50' }, { result: '7', range: '5 - 10; > 10', flag: 'N' }, { result: '7', range: '0.5-50' },
    { result: '60', range: '>50' }, { result: '120', range: '>= 10' }, { result: '120', range: '(≥10)' }, { result: '120', range: '>50;' },
    { result: '120', range: '>=10', flag: 'N' }, { result: '120', range: '> 50 (Normal)' }, { result: '120', range: 'Normal: >50' },
    { result: '120', range: '10 or more' }, { result: '120', range: 'over 10' }, { result: '120', range: '10+' }, { result: '120', range: 'Normal: <50; Abnormal: 50 or more' },
    { result: '62', range: '< 50 (Normal); 50 - 75 (Borderline); > 75 (High)' }, { result: '50', range: '< 50 Normal; 50 - 75 Borderline' },
    { result: '62', range: '< 50; 50 - 75; > 75' }, { result: '7', range: '< 4; 4 - 10; > 10' }, { range: '< 50 (Normal); 50 - 75; > 75 (High)' },
    { range: '< 50; 50 - 75; > 75' }, { range: '0 - 10; 10 - 50; >= 50' }, { result: '62', flag: 'Normal', range: '< 50; 50 - 75; > 75' },
    { flag: 'Normal', range: '> 75; 50 - 75; < 50' }, { flag: 'Normal', range: '< 50; < 20' }, { flag: 'Normal', range: '< 50; 20 - 30; > 75' },
    { flag: 'Normal', range: '<50; 50-75; >75 ng/mL' }, { flag: 'Normal', range: '<50; >50 or symptoms' }, { range: '5 - 10; > 10' },
    { range: '<50 Normal; >=50 ng/mL High' }, { range: 'Normal: <50; High: >=50 ng/mL' }, { range: '< 50 (Borderline); > 75 (High)' },
    { result: '60', range: '< 100 (Normal); 50 - 75 (Borderline); > 75 (High)' }, { result: '30', range: '< 50 Normal; > 20 High' },
    { range: 'Normal < 50 (High)' }, { range: '< 50 (Normal); < 10 (Negative)' }, { range: '> 5 (Normal); < 5 (High)' }, { range: '< 50 (Not normal); > 75 (High)' },
    { result: '50' }, { result: '51' }, { result: '>5' }, { result: '>55' },
    { result: 'Borderline' }, { flag: 'borderline' }, { range: '' }, { unit: '' },
    { result: 'Negative', flag: 'Positive' }, { result: 'Positive', flag: 'Negative' },
    { flag: 'Positive' }, { flag: 'H' }, { result: '60', flag: 'Negative' },
    { result: '60', range: 'Normal: <50; Borderline: 50-100; High: >100' }, { range: '<50; High: >100' },
    { range: 'Normal: <50; Negative: <20' }, { range: 'Borderline: 5-10' }, { result: '60', flag: 'Normal' }, { flag: '*' },
    { result: '60', flag: 'High', range: '' }, { range: '<50 ng/mL' },
    { result: '7 ng/mL' }, { unit: 'µg/g ng/mL' }, { range: '0-10, 11-50 borderline' },
    { range: '7-10' }, { range: '10-50' }, { result: '<40', range: '10-50' },
    { result: '1,050' }, { result: '1.050', range: '<20,5' }, { range: '<1,050' },
    { range: '1 050 µg Hb/g' }, { range: '1 050' }, { result: '1 050' }, { result: '1O' }, { result: 'N3gative' },
    { result: '', flag: 'N' }, { result: '', flag: 'Normal' }, { result: '≤ 50' }, { result: '≤ 50', flag: 'H' }, { name: 'fHb', unit: 'mg/L' }, { name: 'Stool immunoassay' }, { result: '≤ 40', range: '10-50' }, { result: '<10', range: '<10', flag: 'High' }, { result: '<10', range: '5-10' }, { name: 'fitness' },
    { result: 'Negative (comment)' }, { result: '7\nPositive' }, { result: '7e1' },
    { previous: null }, { result: 'Positive', previous: null },
  ];
  it.each(traps)('refuses ambiguous cell %#', row => {
    expect(readStoolTest([{ ...measured, ...row }])).toEqual({ kind: 'unclear' });
  });

  it.each([['Negative', 'normal'], ['Positive', 'abnormal']])('US-12 AC35: reads a repeated %s once', (result, expected) => {
    const row = { ...sample, result };
    expect(readStoolTest([row, { ...row }])).toEqual({
      kind: 'clear', result: expected, printed: result, day: sample.day, symptoms: '',
    });
  });

  it.each<Partial<StoolTest>>([
    { name: 'fit' }, { result: 'negative' }, { flag: 'N' }, { unit: measured.unit },
    { range: measured.range }, { day: '' }, { symptoms: 'yes' }, { previous: null },
  ])('US-12 AC35: a difference in %j keeps two current samples unclear', change => {
    expect(readStoolTest([sample, { ...sample, ...change }])).toEqual({ kind: 'unclear' });
  });

  it('requires exactly one distinct current sample', () => {
    const positive = { ...sample, result: 'Positive' };
    expect(readStoolTest([sample, positive])).toEqual({ kind: 'unclear' });
    expect(readStoolTest([{ ...sample, previous: null }, positive])).toEqual({ kind: 'unclear' });
    expect(readStoolTest([{ ...sample, previous: true }])).toEqual({ kind: 'none' });
    expect(readStoolTest([{ ...sample, previous: true }, positive])).toEqual({
      kind: 'clear', result: 'abnormal', printed: 'Positive', day: sample.day, symptoms: '',
    });
  });

  it.each<[string, Partial<StoolTest>]>([
    ['a second specimen', { name: 'FIT specimen 2', result: 'Positive' }],
    ['another name', { name: 'FOB (immunochemical)', result: 'Positive' }],
    ['a name it does not know', { name: 'Stool test 2', result: 'Positive' }],
    ['a guaiac test', { name: 'gFOBT', result: 'Positive' }],
    ['a mixed test', { name: 'Faecal haemoglobin/transferrin', result: 'Positive' }],
    ['blood and parasites', { name: 'Faecal occult blood and parasites', result: 'Positive' }],
    ['a named combination', { name: 'FIT with calprotectin', result: 'Positive' }],
    ['a pending sample', { result: 'Pending' }],
    ['a sample with too little', { result: 'Insufficient' }],
    ['a positive with a remark', { result: 'Positive (insufficient for repeat)' }],
  ])('a negative beside %s is unclear', (_, other) => {
    expect(readStoolTest([sample, { ...sample, ...other }])).toEqual({ kind: 'unclear' });
    expect(readStoolTest([{ ...sample, ...other }, sample])).toEqual({ kind: 'unclear' });
  });

  it('never repeats a unit printed in the result cell', () => {
    expect(readStoolTest([{ ...measured, result: '7 µg Hb/g' }])).toMatchObject({ printed: '7 µg Hb/g' });
  });

  it('keeps symptom wording and the printed cells, without guessing a day', () => {
    const symptoms = 'Change in bowel habit';
    expect(readStoolTest([{ ...measured, symptoms, day: '2026-02-30' }])).toEqual({
      kind: 'clear', result: 'normal', printed: '7 µg Hb/g', day: null, symptoms,
    });
  });
});
