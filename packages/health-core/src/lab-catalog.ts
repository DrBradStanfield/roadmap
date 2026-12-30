/**
 * Always resolve reported names to catalogue keys before deduping or matching.
 * Uncatalogued tests, including printed non-HDL cholesterol, keep their reported unit.
 */
import { groupedNumber } from './english';
import { METRIC_LABELS } from './mappings';
import { rangeFault, UNIT_DEFS, type ValidationRange } from './units';
import { shareEntries, shareRanges } from './lab-catalog-shares';

export type LabGroupId =
  | 'renal'
  | 'liver'
  | 'haematology'
  | 'thyroid'
  | 'hormones'
  | 'vitamins'
  | 'inflammation'
  | 'metabolic';

export interface LabGroup {
  id: LabGroupId;
  label: string;
  icon: 'kidney' | 'liver' | 'droplet' | 'thyroid' | 'hormones' | 'vitamins' | 'flame' | 'flask';
}

export interface LabCatalogEntry {
  /** Stable merge and dedup key. */
  key: string;
  label: string;
  group: LabGroupId;
  /** Canonical storage and display unit. */
  unit: string;
  aliases: string[];
  /** Lowercase spellings on the same scale as `unit`. */
  unitAliases?: string[];
  /** Lowercase spellings after `normalizeLabUnit` mapped to the multiplier to reach `unit`. */
  conversions?: Record<string, number>;
  /** Extra conversions unlocked only by specific printed names (e.g. BUN in mg/dL). */
  nameConversions?: Array<{ names: string[]; conversions: Record<string, number> }>;
  /** Count key this test is a share of (e.g. Neutrophils in % files here, never multiplied out). */
  shareOf?: string;
  /** Refuse a value or printed high bound above this in `unit` after a factor of 1000 or more. Never rescale it. */
  ceiling?: number;
}

/** For these counts, G/L means giga per litre (×10⁹/L). */
const COUNT_ALIASES_9 = ['×10³/µl', 'k/µl', 'thou/µl', 'thousand/µl', 'g/l'];
/** ×10¹²/L */
const COUNT_ALIASES_12 = ['×10⁶/µl', 'm/µl', 'million/µl', 't/l'];
/** Counted per µL (10⁻⁶ L); only whole numbers convert. */
const CELLS_PER_UL = 'cells/µl';
const COUNT_PER_UL = { [CELLS_PER_UL]: 0.001 };
const WHOLE_COUNT = 'Counts of cells per µL are whole numbers on the same scale as their printed range, so this row is refused, never rescaled';
const WHOLE_COUNT_NOTE = `${WHOLE_COUNT}: check whether the report means thousands per µL (×10³/µL)`;
const SCALE_NOTE = 'the value and its printed range are on different scales, so the row was not stored';
const NOT_ON_YOUR_OWN = 'do not re-send it in another unit on your own';
/** Only WBC and platelets get the low-side scale check; other counts can legitimately be near zero. */
const LOW_SIDE_COUNTS = new Set(['wbc', 'platelets']);
const ENZYME_ALIASES = ['iu/l'];
/** mEq/L and mmol/L agree for ions with one charge. */
const MEQ_ALIASES = ['meq/l'];
/** Testosterone 288.42 g/mol. */
const FREE_TESTOSTERONE = { 'pg/ml': 3.467, 'ng/dl': 34.67, 'nmol/l': 1000 };
/** Glucose 180.16 g/mol. */
const GLUCOSE = { 'mg/dl': 0.05551 };
const GONADOTROPHIN_ALIASES = ['miu/ml', 'mu/ml', 'u/l'];
/** LabCorp can leave the body surface area unit off eGFR. */
const EGFR_ALIASES = ['ml/min/1.73 m²', 'ml/min/1.73'];
const absolute = (...names: string[]) => names.flatMap((n) => [`${n} (absolute)`, `absolute ${n}`, `${n} abs`]);
/** Same scale as µg/L. */
const NG_PER_ML = ['ng/ml'];
/** Same scale as ng/L. */
const PG_PER_ML = ['pg/ml'];
const MG_DL_TO_G_L = { 'mg/dl': 0.01 };

export const LAB_GROUPS: LabGroup[] = [
  { id: 'renal', label: 'Renal & electrolytes', icon: 'kidney' },
  { id: 'liver', label: 'Liver', icon: 'liver' },
  { id: 'haematology', label: 'Blood count', icon: 'droplet' },
  { id: 'thyroid', label: 'Thyroid', icon: 'thyroid' },
  { id: 'hormones', label: 'Hormones', icon: 'hormones' },
  { id: 'vitamins', label: 'Vitamins & minerals', icon: 'vitamins' },
  { id: 'inflammation', label: 'Inflammation', icon: 'flame' },
  { id: 'metabolic', label: 'Metabolic', icon: 'flask' },
];

export const LAB_CATALOG: LabCatalogEntry[] = [
  { key: 'sodium', label: 'Sodium', group: 'renal', unit: 'mmol/L', aliases: ['na', 'na+'], unitAliases: MEQ_ALIASES },
  { key: 'potassium', label: 'Potassium', group: 'renal', unit: 'mmol/L', aliases: ['k', 'k+'], unitAliases: MEQ_ALIASES },
  { key: 'chloride', label: 'Chloride', group: 'renal', unit: 'mmol/L', aliases: ['cl', 'cl-'], unitAliases: MEQ_ALIASES },
  { key: 'bicarbonate', label: 'Bicarbonate', group: 'renal', unit: 'mmol/L', aliases: ['hco3', 'co2', 'total co2', 'carbon dioxide, total', 'carbon dioxide'], unitAliases: MEQ_ALIASES },
  {
    key: 'urea', label: 'Urea', group: 'renal', unit: 'mmol/L', aliases: ['bun', 'blood urea nitrogen', 'urea nitrogen', 'urea nitrogen (bun)', 'blood urea nitrogen (bun)', 'urea (bun)'],
    // Only nitrogen names disambiguate mg/dL here. "Urea (BUN)" could mean the molecule.
    // Urea nitrogen is the two N atoms, 28.014 g/mol.
    nameConversions: [{ names: ['bun', 'blood urea nitrogen', 'urea nitrogen', 'urea nitrogen (bun)', 'blood urea nitrogen (bun)'], conversions: { 'mg/dl': 0.357 } }],
  },
  { key: 'urate', label: 'Urate', group: 'renal', unit: 'mmol/L', aliases: ['uric acid'], conversions: { 'mg/dl': 0.05948, 'µmol/l': 0.001 } }, // urate 168.11 g/mol
  { key: 'urine_acr', label: 'Urine ACR', group: 'renal', unit: 'mg/mmol', aliases: ['albumin creatinine ratio', 'acr', 'microalbumin ratio'], conversions: { 'mg/g': 0.113, 'mg/g creat': 0.113, 'mg/g creatinine': 0.113 } }, // creatinine 113.12 g/mol
  { key: 'urine_creatinine', label: 'Urine creatinine', group: 'renal', unit: 'mmol/L', aliases: ['creatinine urine', 'urinary creatinine', 'creatinine (urine)'], conversions: { 'mg/dl': 0.0884, 'µmol/l': 0.001 } }, // creatinine 113.12 g/mol
  { key: 'urine_pcr', label: 'Urine PCR', group: 'renal', unit: 'mg/mmol', aliases: ['protein creatinine ratio', 'protein:creatinine ratio', 'urine protein creatinine ratio', 'upcr'], conversions: { 'mg/g': 0.113, 'mg/g creat': 0.113, 'mg/g creatinine': 0.113, 'mg/mg': 113.12 } }, // creatinine 113.12 g/mol
  { key: 'cystatin_c', label: 'Cystatin C', group: 'renal', unit: 'mg/L', aliases: [] },
  // Keep eGFR from creatinine, cystatin C and both markers in three separate slots.
  { key: 'egfr', label: 'eGFR', group: 'renal', unit: 'mL/min/1.73m²', aliases: ['estimated gfr', 'gfr', 'estimated glomerular filtration rate', 'egfr (ckd-epi)'], unitAliases: EGFR_ALIASES },
  { key: 'egfr_cystatin', label: 'eGFR (cystatin C)', group: 'renal', unit: 'mL/min/1.73m²', aliases: ['egfrcys', 'egfr cystatin c', 'egfr cystatin'], unitAliases: EGFR_ALIASES },
  { key: 'egfr_combined', label: 'eGFR (creatinine-cystatin C)', group: 'renal', unit: 'mL/min/1.73m²', aliases: ['egfrcr-cys', 'egfr cr-cys', 'egfr creatinine-cystatin c'], unitAliases: EGFR_ALIASES },
  { key: 'anion_gap', label: 'Anion gap', group: 'renal', unit: 'mmol/L', aliases: [], unitAliases: MEQ_ALIASES },
  // Bare "osmolality" is excluded because it is often urine osmolality.
  { key: 'osmolality_serum', label: 'Osmolality (serum)', group: 'renal', unit: 'mOsm/kg', aliases: ['serum osmolality', 'plasma osmolality', 'osmolality, serum', 'osmolality, plasma', 'osmolality (plasma)'], unitAliases: ['mmol/kg', 'mosmol/kg'] },

  { key: 'alt', label: 'ALT', group: 'liver', unit: 'U/L', aliases: ['alanine aminotransferase', 'sgpt', 'alt (sgpt)'], unitAliases: ENZYME_ALIASES },
  { key: 'ast', label: 'AST', group: 'liver', unit: 'U/L', aliases: ['aspartate aminotransferase', 'sgot', 'ast (sgot)'], unitAliases: ENZYME_ALIASES },
  { key: 'ggt', label: 'GGT', group: 'liver', unit: 'U/L', aliases: ['gamma gt', 'gamma-glutamyl transferase', 'γ-gt', 'ggtp', 'gamma gt (ggt)'], unitAliases: ENZYME_ALIASES },
  { key: 'alp', label: 'ALP', group: 'liver', unit: 'U/L', aliases: ['alkaline phosphatase', 'alk phos', 'alk. phosphatase'], unitAliases: ENZYME_ALIASES },
  { key: 'bilirubin_total', label: 'Bilirubin (total)', group: 'liver', unit: 'µmol/L', aliases: ['total bilirubin', 'bilirubin', 'bilirubin, total'], conversions: { 'mg/dl': 17.1 } }, // bilirubin 584.66 g/mol
  { key: 'bilirubin_direct', label: 'Bilirubin (direct)', group: 'liver', unit: 'µmol/L', aliases: ['direct bilirubin', 'conjugated bilirubin', 'bilirubin, direct'], conversions: { 'mg/dl': 17.1 } }, // bilirubin 584.66 g/mol
  { key: 'ldh', label: 'LDH', group: 'liver', unit: 'U/L', aliases: ['lactate dehydrogenase', 'ld'], unitAliases: ENZYME_ALIASES },
  { key: 'albumin', label: 'Albumin', group: 'liver', unit: 'g/L', aliases: [], conversions: { 'g/dl': 10 } },
  { key: 'total_protein', label: 'Total protein', group: 'liver', unit: 'g/L', aliases: ['protein total', 'protein', 'protein, total'], conversions: { 'g/dl': 10 } },
  { key: 'globulin', label: 'Globulin', group: 'liver', unit: 'g/L', aliases: ['globulin, total'], conversions: { 'g/dl': 10 } },
  { key: 'bilirubin_indirect', label: 'Bilirubin (indirect)', group: 'liver', unit: 'µmol/L', aliases: ['indirect bilirubin', 'unconjugated bilirubin', 'bilirubin, indirect'], conversions: { 'mg/dl': 17.1 } }, // bilirubin 584.66 g/mol
  { key: 'lipase', label: 'Lipase', group: 'liver', unit: 'U/L', aliases: ['serum lipase'], unitAliases: ENZYME_ALIASES },
  { key: 'amylase', label: 'Amylase', group: 'liver', unit: 'U/L', aliases: ['serum amylase'], unitAliases: ENZYME_ALIASES },

  { key: 'haemoglobin', label: 'Haemoglobin', group: 'haematology', unit: 'g/L', aliases: ['hemoglobin', 'hb', 'hgb', 'haemoglobin (hb)'], conversions: { 'g/dl': 10, 'mmol/l': 16.11 } }, // Hb per haem 16.11 g/mmol (Dutch convention)
  { key: 'haematocrit', label: 'Haematocrit', group: 'haematology', unit: 'L/L', aliases: ['hematocrit', 'hct', 'pcv', 'packed cell volume', 'haematocrit (hct)'], unitAliases: ['ratio', 'fraction'], conversions: { '%': 0.01 } },
  { key: 'rbc', label: 'RBC', group: 'haematology', unit: '×10¹²/L', aliases: ['red blood cells', 'red blood cell count', 'red cell count', 'erythrocytes'], unitAliases: COUNT_ALIASES_12 },
  { key: 'wbc', label: 'WBC', group: 'haematology', unit: '×10⁹/L', aliases: ['white blood cells', 'white blood cell count', 'white cell count', 'total white cell count', 'leukocytes', 'leucocytes'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'platelets', label: 'Platelets', group: 'haematology', unit: '×10⁹/L', aliases: ['platelet count', 'plt'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'neutrophils', label: 'Neutrophils', group: 'haematology', unit: '×10⁹/L', aliases: ['neutrophil count', 'neut', ...absolute('neutrophils')], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'lymphocytes', label: 'Lymphocytes', group: 'haematology', unit: '×10⁹/L', aliases: ['lymphocyte count', ...absolute('lymphocytes'), 'lymphs (absolute)'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'monocytes', label: 'Monocytes', group: 'haematology', unit: '×10⁹/L', aliases: ['monocyte count', ...absolute('monocytes'), 'monocytes(absolute)'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'eosinophils', label: 'Eosinophils', group: 'haematology', unit: '×10⁹/L', aliases: ['eosinophil count', ...absolute('eosinophils'), 'eos (absolute)'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'basophils', label: 'Basophils', group: 'haematology', unit: '×10⁹/L', aliases: ['basophil count', ...absolute('basophils'), 'baso (absolute)'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'mcv', label: 'MCV', group: 'haematology', unit: 'fL', aliases: ['mean cell volume', 'mean corpuscular volume'] },
  { key: 'mch', label: 'MCH', group: 'haematology', unit: 'pg', aliases: ['mean cell haemoglobin', 'mean corpuscular hemoglobin'] },
  { key: 'mchc', label: 'MCHC', group: 'haematology', unit: 'g/L', aliases: ['mean cell haemoglobin concentration', 'mean corpuscular hemoglobin concentration'], conversions: { 'g/dl': 10 } },
  { key: 'rdw', label: 'RDW', group: 'haematology', unit: '%', aliases: ['red cell distribution width', 'rdw-cv', 'rdw cv'] },
  // RDW-SD in fL must stay separate from RDW-CV in %.
  { key: 'rdw_sd', label: 'RDW-SD', group: 'haematology', unit: 'fL', aliases: [] },
  { key: 'mpv', label: 'MPV', group: 'haematology', unit: 'fL', aliases: ['mean platelet volume'] },
  { key: 'immature_granulocytes', label: 'Immature granulocytes', group: 'haematology', unit: '×10⁹/L', aliases: ['immature granulocyte count', 'immature grans (abs)'], unitAliases: COUNT_ALIASES_9, conversions: COUNT_PER_UL },
  { key: 'reticulocytes', label: 'Reticulocytes', group: 'haematology', unit: '×10⁹/L', aliases: ['reticulocyte count', 'retic count', 'absolute reticulocyte count'], unitAliases: COUNT_ALIASES_9, conversions: { '×10¹²/l': 1000 }, ceiling: 2000 },
  { key: 'nrbc', label: 'NRBC', group: 'haematology', unit: '×10⁹/L', aliases: ['nucleated red blood cells', 'nucleated rbc', 'nucleated red cells'], unitAliases: COUNT_ALIASES_9 },
  ...shareEntries(),
  // Only FEU spellings convert: bare ng/mL is often DDU (roughly half FEU).
  { key: 'd_dimer', label: 'D-dimer', group: 'haematology', unit: 'mg/L FEU', aliases: [], unitAliases: ['mg/l (feu)', 'µg/ml feu', 'µg/ml (feu)'], conversions: { 'ng/ml feu': 0.001, 'ng/ml (feu)': 0.001, 'µg/l feu': 0.001, 'µg/l (feu)': 0.001 } },
  { key: 'fibrinogen', label: 'Fibrinogen', group: 'haematology', unit: 'g/L', aliases: [], conversions: MG_DL_TO_G_L },

  { key: 'tsh', label: 'TSH', group: 'thyroid', unit: 'mIU/L', aliases: ['thyroid stimulating hormone', 'thyrotropin', 'tsh (thyroid stimulating hormone)'], unitAliases: ['µiu/ml', 'mu/l', 'µu/ml', 'microiu/ml', 'mciu/ml'] },
  { key: 'ft4', label: 'Free T4', group: 'thyroid', unit: 'pmol/L', aliases: ['free thyroxine', 't4 free', 'free t4', 't4, free', 'free t4 (ft4)', 'free thyroxine (ft4)'], conversions: { 'ng/dl': 12.87 } }, // thyroxine 776.87 g/mol
  { key: 'ft3', label: 'Free T3', group: 'thyroid', unit: 'pmol/L', aliases: ['free triiodothyronine', 't3 free', 'free t3', 't3, free'], conversions: { 'pg/ml': 1.536 } }, // triiodothyronine 650.97 g/mol
  { key: 'anti_tpo', label: 'Anti-TPO', group: 'thyroid', unit: 'IU/mL', aliases: ['tpo antibodies', 'thyroid peroxidase antibodies', 'anti thyroid peroxidase', 'tpoab', 'thyroid peroxidase (tpo) ab'], unitAliases: ['kiu/l', 'u/ml'] },
  // Bare "T4" and "T3" are excluded because they are ambiguous between total and free.
  { key: 'total_t4', label: 'Total T4', group: 'thyroid', unit: 'nmol/L', aliases: ['t4 total', 't4, total', 'thyroxine (t4)', 'total thyroxine'], conversions: { 'µg/dl': 12.87 } }, // thyroxine 776.87 g/mol
  { key: 'total_t3', label: 'Total T3', group: 'thyroid', unit: 'nmol/L', aliases: ['t3 total', 't3, total', 'triiodothyronine (t3)', 'total triiodothyronine'], conversions: { 'ng/dl': 0.01536, 'ng/ml': 1.536, 'µg/l': 1.536 } }, // triiodothyronine 650.97 g/mol
  { key: 'reverse_t3', label: 'Reverse T3', group: 'thyroid', unit: 'pmol/L', aliases: ['rt3', 'reverse triiodothyronine'], conversions: { 'pg/ml': 1.536, 'ng/dl': 15.36, 'nmol/l': 1000 }, ceiling: 10000 }, // reverse T3 650.97 g/mol
  // Two scales share the free thyroxine index name. Leave it uncatalogued.
  // T3 uptake takes percent only. Refuse THBR and arbitrary units.
  { key: 't3_uptake', label: 'T3 uptake', group: 'thyroid', unit: '%', aliases: ['t-uptake', 't3u'] },
  { key: 'thyroglobulin', label: 'Thyroglobulin', group: 'thyroid', unit: 'µg/L', aliases: [], unitAliases: NG_PER_ML },
  // Never convert across antibody assays.
  { key: 'anti_tg', label: 'Anti-Tg', group: 'thyroid', unit: 'IU/mL', aliases: ['thyroglobulin antibodies', 'anti-thyroglobulin', 'anti thyroglobulin antibodies', 'tgab'], unitAliases: ['kiu/l'] },
  // U/L is refused because older non-WHO TRAb assays are not IU/L.
  { key: 'trab', label: 'TRAb', group: 'thyroid', unit: 'IU/L', aliases: ['tsh receptor antibodies', 'tsh receptor antibody', 'thyrotropin receptor antibodies'] },

  { key: 'testosterone_total', label: 'Testosterone (total)', group: 'hormones', unit: 'nmol/L', aliases: ['total testosterone', 'testosterone', 'testosterone, total', 'plasma testosterone'], conversions: { 'ng/dl': 0.0347, 'ng/ml': 3.467 } }, // testosterone 288.42 g/mol
  // Measured and calculated free testosterone must stay separate slots.
  { key: 'free_testosterone', label: 'Free testosterone', group: 'hormones', unit: 'pmol/L', aliases: ['testosterone, free'], conversions: FREE_TESTOSTERONE, ceiling: 10000 },
  { key: 'free_testosterone_calculated', label: 'Free testosterone (calculated)', group: 'hormones', unit: 'pmol/L', aliases: ['calculated free testosterone', 'cft', 'calculated free t'], conversions: FREE_TESTOSTERONE, ceiling: 10000 },
  { key: 'shbg', label: 'SHBG', group: 'hormones', unit: 'nmol/L', aliases: ['sex hormone binding globulin', 'shbg (sex hormone binding globulin)'] },
  { key: 'estradiol', label: 'Estradiol', group: 'hormones', unit: 'pmol/L', aliases: ['oestradiol', 'e2'], conversions: { 'pg/ml': 3.671, 'ng/l': 3.671 } }, // estradiol 272.38 g/mol
  // Refuse ng/mL for prolactin. The mIU factor depends on the assay (~21.2 for the WHO 3rd IS).
  { key: 'prolactin', label: 'Prolactin', group: 'hormones', unit: 'mIU/L', aliases: [], unitAliases: ['µiu/ml', 'mu/l', 'µu/ml', 'microiu/ml', 'mciu/ml'] },
  // Dr Brad's rule: untimed "cortisol" maps to morning cortisol. Salivary and urine cortisol are excluded.
  { key: 'cortisol_am', label: 'Cortisol (morning)', group: 'hormones', unit: 'nmol/L', aliases: ['cortisol', 'am cortisol', 'cortisol, am', 'cortisol (am)', 'morning cortisol', 'cortisol, morning', 'cortisol morning'], conversions: { 'µg/dl': 27.59 } }, // cortisol 362.46 g/mol
  { key: 'cortisol_random', label: 'Cortisol (random)', group: 'hormones', unit: 'nmol/L', aliases: ['random cortisol', 'cortisol, random'], conversions: { 'µg/dl': 27.59 } }, // cortisol 362.46 g/mol
  { key: 'cortisol_pm', label: 'Cortisol (PM)', group: 'hormones', unit: 'nmol/L', aliases: ['pm cortisol', 'cortisol, pm', 'evening cortisol', 'cortisol, evening', 'cortisol (evening)', 'cortisol evening', 'midnight cortisol', 'cortisol, midnight', 'cortisol (midnight)', 'cortisol midnight'], conversions: { 'µg/dl': 27.59 } }, // cortisol 362.46 g/mol
  { key: 'psa_free', label: 'PSA (free)', group: 'hormones', unit: 'µg/L', aliases: ['free psa', 'psa, free'], unitAliases: ['ng/ml'] },
  { key: 'lh', label: 'LH', group: 'hormones', unit: 'IU/L', aliases: ['luteinising hormone', 'luteinizing hormone'], unitAliases: GONADOTROPHIN_ALIASES },
  { key: 'fsh', label: 'FSH', group: 'hormones', unit: 'IU/L', aliases: ['follicle stimulating hormone'], unitAliases: GONADOTROPHIN_ALIASES },
  { key: 'progesterone', label: 'Progesterone', group: 'hormones', unit: 'nmol/L', aliases: [], conversions: { 'ng/ml': 3.180 } }, // progesterone 314.46 g/mol
  { key: 'dhea_s', label: 'DHEA-S', group: 'hormones', unit: 'µmol/L', aliases: ['dheas', 'dhea sulphate', 'dhea sulfate', 'dehydroepiandrosterone sulfate', 'dehydroepiandrosterone sulphate'], conversions: { 'µg/dl': 0.02714 } }, // DHEA sulfate 368.49 g/mol
  { key: 'igf1', label: 'IGF-1', group: 'hormones', unit: 'nmol/L', aliases: ['igf 1', 'insulin-like growth factor 1', 'somatomedin c'], conversions: { 'ng/ml': 0.1307, 'µg/l': 0.1307 } }, // IGF-1 7649 g/mol
  { key: 'pth', label: 'PTH', group: 'hormones', unit: 'pmol/L', aliases: ['parathyroid hormone', 'intact pth', 'pth intact', 'pth, intact'], conversions: { 'pg/ml': 0.1061, 'ng/l': 0.1061 } }, // PTH 1-84 9424.7 g/mol (UniProt P01270, residues 32-115)
  { key: 'amh', label: 'AMH', group: 'hormones', unit: 'pmol/L', aliases: ['anti-mullerian hormone', 'anti-müllerian hormone', 'anti mullerian hormone'], conversions: { 'ng/ml': 7.14 } }, // 140 kDa dimer convention
  { key: 'bioavailable_testosterone', label: 'Bioavailable testosterone', group: 'hormones', unit: 'nmol/L', aliases: ['testosterone, bioavailable'], conversions: { 'ng/dl': 0.0347 } }, // testosterone 288.42 g/mol
  { key: 'psa_free_percent', label: 'PSA (% free)', group: 'hormones', unit: '%', aliases: ['% free psa', 'percent free psa', 'free psa %', 'psa % free'] },
  { key: 'estrone', label: 'Estrone', group: 'hormones', unit: 'pmol/L', aliases: ['oestrone', 'e1'], conversions: { 'pg/ml': 3.699 } }, // estrone 270.37 g/mol
  { key: 'androstenedione', label: 'Androstenedione', group: 'hormones', unit: 'nmol/L', aliases: [], conversions: { 'ng/dl': 0.03492, 'ng/ml': 3.492 } }, // androstenedione 286.41 g/mol
  { key: 'oh_progesterone_17', label: '17-OH progesterone', group: 'hormones', unit: 'nmol/L', aliases: ['17-hydroxyprogesterone', '17 hydroxyprogesterone', '17-ohp'], conversions: { 'ng/dl': 0.03026, 'ng/ml': 3.026 } }, // 17-hydroxyprogesterone 330.46 g/mol
  { key: 'dht', label: 'DHT', group: 'hormones', unit: 'nmol/L', aliases: ['dihydrotestosterone'], conversions: { 'ng/dl': 0.03443, 'pg/ml': 0.003443 } }, // dihydrotestosterone 290.44 g/mol
  { key: 'acth', label: 'ACTH', group: 'hormones', unit: 'pmol/L', aliases: ['adrenocorticotropic hormone', 'corticotropin'], conversions: { 'pg/ml': 0.2202, 'ng/l': 0.2202 } }, // ACTH 1-39 4541 g/mol
  { key: 'gh', label: 'Growth hormone', group: 'hormones', unit: 'µg/L', aliases: ['hgh', 'human growth hormone', 'somatotropin'], unitAliases: NG_PER_ML }, // mIU/L is assay-dependent: refused
  { key: 'hcg', label: 'hCG', group: 'hormones', unit: 'IU/L', aliases: ['beta hcg', 'beta-hcg', 'b-hcg', 'human chorionic gonadotropin', 'total hcg'], unitAliases: ['miu/ml', 'mu/ml'] },

  { key: 'vitamin_d', label: 'Vitamin D (25-OH)', group: 'vitamins', unit: 'nmol/L', aliases: ['25-hydroxyvitamin d', '25-oh vitamin d', 'vitamin d3', '25(oh)d', 'vitamin d, 25-hydroxy', '25-hydroxy vitamin d', '25 oh vitamin d', 'vitamin d (25 oh)'], conversions: { 'ng/ml': 2.496, 'µg/l': 2.496 } }, // 25-OH-D 400.64 g/mol
  { key: 'vitamin_b12', label: 'Vitamin B12', group: 'vitamins', unit: 'pmol/L', aliases: ['b12', 'cobalamin', 'vitamin b12 (cobalamin)'], conversions: { 'pg/ml': 0.738, 'ng/l': 0.738 } }, // cyanocobalamin 1355.4 g/mol
  { key: 'b12_active', label: 'Active B12', group: 'vitamins', unit: 'pmol/L', aliases: ['holotranscobalamin', 'holotc'] },
  { key: 'folate', label: 'Folate', group: 'vitamins', unit: 'nmol/L', aliases: ['folic acid', 'serum folate', 'folate, serum'], conversions: { 'ng/ml': 2.266, 'µg/l': 2.266 } }, // folate 441.4 g/mol
  { key: 'ferritin', label: 'Ferritin', group: 'vitamins', unit: 'µg/L', aliases: ['ferritin (serum)'], unitAliases: ['ng/ml'] },
  { key: 'iron', label: 'Iron', group: 'vitamins', unit: 'µmol/L', aliases: ['serum iron', 'iron, total'], conversions: { 'µg/dl': 0.179 } }, // iron 55.845 g/mol
  { key: 'tibc', label: 'TIBC', group: 'vitamins', unit: 'µmol/L', aliases: ['total iron binding capacity', 'iron binding capacity'], conversions: { 'µg/dl': 0.179 } }, // iron 55.845 g/mol
  { key: 'transferrin', label: 'Transferrin', group: 'vitamins', unit: 'g/L', aliases: [], conversions: { 'mg/dl': 0.01 } },
  { key: 'transferrin_sat', label: 'Transferrin saturation', group: 'vitamins', unit: '%', aliases: ['tsat', 'iron saturation', 'transferrin saturation', 'transferrin saturation %'] },
  { key: 'magnesium', label: 'Magnesium', group: 'vitamins', unit: 'mmol/L', aliases: ['mg'], conversions: { 'mg/dl': 0.4114, 'meq/l': 0.5 } }, // magnesium 24.305 g/mol. Mg²⁺ carries two charges.
  { key: 'calcium_corrected', label: 'Calcium (corrected)', group: 'vitamins', unit: 'mmol/L', aliases: ['corrected calcium', 'adjusted calcium'], conversions: { 'mg/dl': 0.2495 } }, // calcium 40.078 g/mol
  { key: 'calcium_total', label: 'Calcium (total)', group: 'vitamins', unit: 'mmol/L', aliases: ['calcium', 'total calcium', 'serum calcium', 'ca'], conversions: { 'mg/dl': 0.2495 } }, // calcium 40.078 g/mol
  { key: 'phosphate', label: 'Phosphate', group: 'vitamins', unit: 'mmol/L', aliases: ['phosphorus', 'inorganic phosphate', 'po4'], conversions: { 'mg/dl': 0.3229 } }, // phosphorus 30.97 g/mol
  { key: 'zinc', label: 'Zinc', group: 'vitamins', unit: 'µmol/L', aliases: [], conversions: { 'µg/dl': 0.153 } }, // zinc 65.38 g/mol
  // Keep red cell folate separate from serum folate, and ionised calcium from total and corrected calcium.
  { key: 'red_cell_folate', label: 'Red cell folate', group: 'vitamins', unit: 'nmol/L', aliases: ['rbc folate', 'erythrocyte folate', 'red blood cell folate'], conversions: { 'ng/ml': 2.266, 'µg/l': 2.266 } }, // folate 441.4 g/mol
  { key: 'calcium_ionised', label: 'Calcium (ionised)', group: 'vitamins', unit: 'mmol/L', aliases: ['ionised calcium', 'ionized calcium', 'free calcium', 'ca++', 'calcium, ionized', 'calcium, ionised'], conversions: { 'mg/dl': 0.2495, 'meq/l': 0.5 } }, // calcium 40.078 g/mol. Ca²⁺ carries two charges.
  { key: 'uibc', label: 'UIBC', group: 'vitamins', unit: 'µmol/L', aliases: ['unsaturated iron binding capacity'], conversions: { 'µg/dl': 0.179 } }, // iron 55.845 g/mol
  { key: 'stfr', label: 'Soluble transferrin receptor', group: 'vitamins', unit: 'mg/L', aliases: [] }, // nmol/L is assay-dependent: refused
  { key: 'copper', label: 'Copper', group: 'vitamins', unit: 'µmol/L', aliases: ['serum copper'], conversions: { 'µg/dl': 0.1574 } }, // copper 63.546 g/mol
  { key: 'caeruloplasmin', label: 'Caeruloplasmin', group: 'vitamins', unit: 'g/L', aliases: ['ceruloplasmin'], conversions: MG_DL_TO_G_L },
  { key: 'selenium', label: 'Selenium', group: 'vitamins', unit: 'µmol/L', aliases: [], conversions: { 'µg/l': 0.01266, 'ng/ml': 0.01266 } }, // selenium 78.971 g/mol
  { key: 'omega3_index', label: 'Omega-3 index', group: 'vitamins', unit: '%', aliases: ['omega 3 index'] },
  { key: 'vitamin_a', label: 'Vitamin A', group: 'vitamins', unit: 'µmol/L', aliases: ['retinol'], conversions: { 'µg/dl': 0.03491 } }, // retinol 286.45 g/mol
  { key: 'vitamin_e', label: 'Vitamin E', group: 'vitamins', unit: 'µmol/L', aliases: ['alpha-tocopherol', 'alpha tocopherol'], conversions: { 'mg/l': 2.322, 'mg/dl': 23.22 } }, // alpha-tocopherol 430.71 g/mol
  { key: 'vitamin_c', label: 'Vitamin C', group: 'vitamins', unit: 'µmol/L', aliases: ['ascorbic acid'], conversions: { 'mg/dl': 56.78 } }, // ascorbic acid 176.12 g/mol
  { key: 'vitamin_b6', label: 'Vitamin B6', group: 'vitamins', unit: 'nmol/L', aliases: ['pyridoxal 5-phosphate', "pyridoxal 5'-phosphate", 'pyridoxal phosphate', 'plp'], conversions: { 'ng/ml': 4.046, 'µg/l': 4.046 } }, // pyridoxal 5'-phosphate 247.14 g/mol
  { key: 'vitamin_b1', label: 'Vitamin B1', group: 'vitamins', unit: 'nmol/L', aliases: ['thiamine', 'thiamin'] }, // thiamine and its diphosphate differ in mass: no factor guessed
  { key: 'mma', label: 'Methylmalonic acid', group: 'vitamins', unit: 'µmol/L', aliases: [], conversions: { 'nmol/l': 0.001 } },

  { key: 'crp', label: 'CRP', group: 'inflammation', unit: 'mg/L', aliases: ['c-reactive protein', 'hs-crp', 'hs crp', 'high sensitivity crp', 'hscrp', 'crp, high sensitivity', 'cardiac crp', 'c reactive protein'], conversions: { 'mg/dl': 10 } },
  { key: 'esr', label: 'ESR', group: 'inflammation', unit: 'mm/hr', aliases: ['erythrocyte sedimentation rate', 'sed rate', 'sedimentation rate'], unitAliases: ['mm/h'] },
  { key: 'procalcitonin', label: 'Procalcitonin', group: 'inflammation', unit: 'µg/L', aliases: [], unitAliases: NG_PER_ML },
  { key: 'ige', label: 'IgE (total)', group: 'inflammation', unit: 'kU/L', aliases: ['total ige', 'immunoglobulin e', 'serum ige'], unitAliases: ['iu/ml', 'kiu/l'] },
  { key: 'rf', label: 'Rheumatoid factor', group: 'inflammation', unit: 'IU/mL', aliases: [], unitAliases: ['kiu/l'] },
  { key: 'anti_ccp', label: 'Anti-CCP', group: 'inflammation', unit: 'U/mL', aliases: ['ccp antibodies', 'anti-cyclic citrullinated peptide', 'cyclic citrullinated peptide antibodies'] },
  { key: 'total_iga', label: 'IgA (total)', group: 'inflammation', unit: 'g/L', aliases: ['total iga', 'iga', 'immunoglobulin a', 'serum iga'], conversions: MG_DL_TO_G_L },
  { key: 'ttg_iga', label: 'tTG-IgA', group: 'inflammation', unit: 'U/mL', aliases: ['tissue transglutaminase iga', 'anti-ttg iga', 'tissue transglutaminase antibody iga'] },

  { key: 'glucose', label: 'Glucose', group: 'metabolic', unit: 'mmol/L', aliases: ['fasting glucose', 'fasting plasma glucose', 'plasma glucose', 'glucose fasting', 'blood glucose', 'fpg', 'fbg', 'glucose, fasting'], conversions: GLUCOSE },
  // Random and fasting glucose must never share a slot.
  { key: 'glucose_random', label: 'Glucose (random)', group: 'metabolic', unit: 'mmol/L', aliases: ['random glucose', 'glucose random', 'non-fasting glucose'], conversions: GLUCOSE },
  { key: 'insulin', label: 'Insulin', group: 'metabolic', unit: 'mIU/L', aliases: ['fasting insulin', 'serum insulin'], unitAliases: ['µiu/ml', 'mu/l', 'µu/ml', 'microiu/ml', 'mciu/ml'], conversions: { 'pmol/l': 0.1667 } }, // 1 µIU/mL = 6.00 pmol/L (the insulin-standardisation convention)
  { key: 'apoa1', label: 'ApoA1', group: 'metabolic', unit: 'g/L', aliases: ['apolipoprotein a1', 'apolipoprotein a-i', 'apo a1', 'apo a-1', 'apoa-1', 'apoa-i'], conversions: { 'mg/dl': 0.01 } },
  { key: 'homocysteine', label: 'Homocysteine', group: 'metabolic', unit: 'µmol/L', aliases: ['total homocysteine', 'plasma homocysteine'] },
  { key: 'ck', label: 'CK', group: 'metabolic', unit: 'U/L', aliases: ['creatine kinase', 'cpk', 'creatine phosphokinase'], unitAliases: ENZYME_ALIASES },
  // pmol/L is refused for natriuretic peptides; bare "troponin" is excluded because T and I are separate tests.
  { key: 'nt_probnp', label: 'NT-proBNP', group: 'metabolic', unit: 'ng/L', aliases: ['nt pro bnp', 'ntprobnp', 'n-terminal pro-bnp', 'n-terminal pro b-type natriuretic peptide'], unitAliases: PG_PER_ML },
  { key: 'bnp', label: 'BNP', group: 'metabolic', unit: 'ng/L', aliases: ['b-type natriuretic peptide', 'brain natriuretic peptide'], unitAliases: PG_PER_ML },
  { key: 'troponin_t', label: 'Troponin T', group: 'metabolic', unit: 'ng/L', aliases: ['hs troponin t', 'hs-troponin t', 'high sensitivity troponin t', 'hs-tnt', 'hs-ctnt'], unitAliases: PG_PER_ML, conversions: { 'µg/l': 1000, 'ng/ml': 1000 } },
  { key: 'troponin_i', label: 'Troponin I', group: 'metabolic', unit: 'ng/L', aliases: ['hs troponin i', 'hs-troponin i', 'high sensitivity troponin i', 'hs-tni', 'hs-ctni'], unitAliases: PG_PER_ML, conversions: { 'µg/l': 1000, 'ng/ml': 1000 } },
  { key: 'c_peptide', label: 'C-peptide', group: 'metabolic', unit: 'pmol/L', aliases: [], conversions: { 'ng/ml': 331.1, 'µg/l': 331.1, 'nmol/l': 1000 }, ceiling: 50000 }, // C-peptide 3020.3 g/mol
  { key: 'eag', label: 'eAG', group: 'metabolic', unit: 'mmol/L', aliases: ['estimated average glucose'], conversions: GLUCOSE },
  { key: 'cholesterol_hdl_ratio', label: 'Cholesterol/HDL ratio', group: 'metabolic', unit: 'ratio', aliases: ['cholesterol total hdl ratio', 'total cholesterol hdl ratio', 'chol/hdl ratio', 'tc/hdl', 'tc/hdl ratio'] },
  { key: 'vldl', label: 'VLDL cholesterol', group: 'metabolic', unit: 'mmol/L', aliases: ['vldl-c', 'vldl chol'], conversions: { 'mg/dl': 0.02586 } }, // cholesterol 386.65 g/mol
  { key: 'lactate', label: 'Lactate', group: 'metabolic', unit: 'mmol/L', aliases: ['lactic acid'], conversions: { 'mg/dl': 0.111 } }, // lactic acid 90.08 g/mol
  { key: 'fructosamine', label: 'Fructosamine', group: 'metabolic', unit: 'µmol/L', aliases: [] },
];

/**
 * Dr Brad's typing-mistake bounds use each test's canonical unit. Grade against the report’s range.
 * Never use these bounds for grading.
 */
export const LAB_PLAUSIBLE_RANGES: Readonly<Record<string, ValidationRange>> = {
  glucose: { min: 0.5, max: 150 },
  glucose_random: { min: 0.5, max: 150 },
  sodium: { min: 70, max: 260 },
  potassium: { min: 0.5, max: 20 },
  urate: { min: 0, max: 6 },
  alt: { min: 0, max: 50000 },
  ast: { min: 0, max: 50000 },
  albumin: { min: 0, max: 80 },
  haemoglobin: { min: 5, max: 300 },
  wbc: { min: 0, max: 2000 },
  platelets: { min: 0, max: 10000 },
  tsh: { min: 0, max: 2000 },
  ft4: { min: 0, max: 200 },
  crp: { min: 0, max: 1000 },
  vitamin_d: { min: 0, max: 2500 },
  vitamin_b12: { min: 0, max: 20000 },
  folate: { min: 0, max: 1000 },
  ferritin: { min: 0, max: 500000 },
  iron: { min: 0, max: 1000 },
  ...shareRanges(),
};

/** Null can also mean no bound or an unaccepted unit. */
export function labPlausibleBound(entry: LabCatalogEntry, value: number, unit: string): 'above' | 'below' | null {
  const converted = canonicalLabValue(entry, value, unit);
  const range = converted && LAB_PLAUSIBLE_RANGES[entry.key];
  return range ? rangeFault(range, converted.value) : null;
}

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
};

const MICRO_CASE: Record<string, string> = { iu: 'IU', u: 'U' };

/** Typography-normalizes unit spellings only; never converts values. */
export function normalizeLabUnit(raw: string): string {
  let u = raw.trim();
  if (!u) return u;
  // Greek small mu (U+03BC) -> micro sign (U+00B5) so LLM variants do not trigger mixedUnits.
  u = u.replace(/μ/g, 'µ');
  u = u.replace(/(?:[x×]\s*)?10\s*(?:(?:e|\^|\*{1,2})\s*(\d+)|(?:\^|\*{1,2})?\(\s*(\d+)\s*\)|([⁰¹²³⁴⁵⁶⁷⁸⁹]+))/i,
    (_, d?: string, b?: string, sup?: string) => `×10${sup ?? (d ?? b)!.split('').map((c) => SUPERSCRIPT_DIGITS[c]).join('')}`);
  u = u.replace(/\bu(mol|g|iu|kat|u)\b/gi,
    (_, s: string) => `µ${MICRO_CASE[s.toLowerCase()] ?? s.toLowerCase()}`);
  u = u.replace(/\bmcg\b/gi, 'µg');
  u = u.replace(/\b(?:ul|mcl)\b/gi, 'µL');
  u = u.replace(/\/l\b/g, '/L');
  // Preserve G/L for counts. An i flag would also match Greek capital Mu.
  u = u.replace(/(^|[\s/])([dDmM]|µ)[lL](?=$|[\s/])/g, (_, pre: string, p: string) => `${pre}${p.toLowerCase()}L`);
  u = u.replace(/m\^?2\b/g, 'm²');
  // Only gm/dL folds (gm/L collides with G/L); mm3/mm³ folds only as a denominator (bare mm³ is volume).
  u = u.replace(/(^|[\s/])gm(?=\/dl(?:$|[\s/]))/gi, '$1g');
  u = u.replace(/(^|[\s/])units?(?=$|[\s/])/gi, '$1U');
  u = u.replace(/(^|[\s/])(?:cmm|cumm|cu[ .]mm|c\.mm)(?=$|[\s/])/gi, '$1µL');
  u = u.replace(/\/mm[3³](?=$|[\s/])/gi, '/µL');
  return u;
}

/** Never relabel a different scale. It must surface in `mixedUnits`. */
export function displayLabUnit(reportedUnit: string | null | undefined, entry?: LabCatalogEntry): string {
  const norm = normalizeLabUnit(reportedUnit ?? '');
  if (entry) {
    const lower = norm.toLowerCase();
    if (lower === entry.unit.toLowerCase() || entry.unitAliases?.includes(lower) || (!lower && factorOf(entry, lower) === 1)) return entry.unit;
  }
  return norm;
}

export function acceptedLabUnits(entry: LabCatalogEntry): string[] {
  return [...new Set([entry.unit, ...spellingsOf(entry).filter((s) => !s.reportedNames).map((s) => s.spelling)])];
}

/** Keep the patient’s value out of the assistant’s refusal message. */
export function labUnitRefusal(entry: LabCatalogEntry, unit: string, fault?: CountFault | null): string {
  if (fault === 'ceiling') return `${entry.label} in "${unit}": ${ceilingNote(entry, unit)}. Ask the person to check the report; ${NOT_ON_YOUR_OWN}`;
  if (fault === 'scale') return `${entry.label} in "${unit}": ${SCALE_NOTE}. Ask the person to check the report; ${NOT_ON_YOUR_OWN}`;
  if (labUnitTaken(entry, unit)) {
    return `${entry.label} in "${unit}" was not stored. ${WHOLE_COUNT}: ask the person whether the report means thousands per µL (×10³/µL); ${NOT_ON_YOUR_OWN}`;
  }
  return `${entry.label} is stored in ${entry.unit}; this record takes ${acceptedLabUnits(entry).join(', ')}, not "${unit}"`;
}

export function labUnitRefusalNote(entry: LabCatalogEntry | undefined, unit: string, fault?: CountFault | null): string | undefined {
  if (fault === 'scale') return SCALE_NOTE;
  if (entry && fault === 'ceiling') return `${ceilingNote(entry, unit)}. Check the report, then add it in ${entry.unit} with + Add a blood test`;
  return labUnitTaken(entry, unit) ? WHOLE_COUNT_NOTE : undefined;
}

/** Names the catalogue ceiling only, never the row's value. */
function ceilingNote(entry: LabCatalogEntry, unit: string): string {
  return `${entry.label} above ${entry.ceiling === undefined ? undefined : groupedNumber(entry.ceiling)} ${entry.unit} is not a measured value, so the printed unit is probably wrong (${normalizeLabUnit(unit)} vs ${entry.unit})`;
}

export function labUnitTaken(entry: LabCatalogEntry | undefined, unit: string): boolean {
  return !!entry && canonicalLabValue(entry, 0, unit) !== null;
}

function spellingsOf(entry: LabCatalogEntry): Array<{ spelling: string; factor: number; reportedNames?: string[] }> {
  return [
    ...(entry.unitAliases ?? []).map((spelling) => ({ spelling, factor: 1 })),
    ...Object.entries(entry.conversions ?? {}).map(([spelling, factor]) => ({ spelling, factor })),
    ...(entry.nameConversions ?? []).flatMap((named) =>
      Object.entries(named.conversions).map(([spelling, factor]) => ({ spelling, factor, reportedNames: named.names }))),
  ];
}

function scaleBy(value: number, factor: number): number {
  return factor === 1 ? value : Math.round(value * factor * 1e6) / 1e6;
}

/** Resolve the printed name first so name-specific factors apply.
 * On null, refuse the value. Never guess its scale. */
export function canonicalLabValue(
  entry: LabCatalogEntry, value: number, unit: string,
): { value: number; unit: string; factor: number } | null {
  const spelling = normalizeLabUnit(unit).toLowerCase();
  const factor = factorOf(entry, spelling);
  if (factor === undefined || countRowFault(entry, spelling, value)) return null;
  return { value: scaleBy(value, factor), unit: entry.unit, factor };
}

/** Checks own properties of `conversions` only to avoid prototype keys like `constructor`. */
function factorOf(entry: LabCatalogEntry, spelling: string): number | undefined {
  if (!spelling) return entry.unit === 'ratio' ? 1 : undefined; // A ratio can print without a unit.
  return spelling === entry.unit.toLowerCase() || entry.unitAliases?.includes(spelling) ? 1 : entry.conversions && Object.prototype.hasOwnProperty.call(entry.conversions, spelling) ? entry.conversions[spelling] : undefined;
}

export type CountFault = 'decimal' | 'scale' | 'ceiling' | 'implausible';

/** Cells per µL require whole counts and bounds on one scale. Refuse mismatches, never rescale. */
function countRowFault(
  entry: LabCatalogEntry, spelling: string, value: number, low?: number | null, high?: number | null,
): CountFault | null {
  if (spelling !== CELLS_PER_UL) return null;
  if (![value, low, high].every((n) => typeof n !== 'number' || Number.isInteger(n))) return 'decimal';
  return offRangeScale(entry, value, low, high) ? 'scale' : null;
}

function offRangeScale(entry: LabCatalogEntry, value: number, low?: number | null, high?: number | null): boolean {
  if (value === 0 || typeof low !== 'number' || typeof high !== 'number') return false;
  return value > high * 100 || (LOW_SIDE_COUNTS.has(entry.key) && value < low / 100);
}

export function labCountFault(
  entry: LabCatalogEntry,
  row: { value: number; unit: string; referenceLow?: number | null; referenceHigh?: number | null },
): CountFault | null {
  const spelling = normalizeLabUnit(row.unit).toLowerCase();
  const fault = countRowFault(entry, spelling, row.value, row.referenceLow, row.referenceHigh);
  const factor = factorOf(entry, spelling);
  if (fault || entry.ceiling === undefined || factor === undefined || factor < 1000) return fault;
  return [row.value, row.referenceHigh].some((n) => typeof n === 'number' && n * factor > entry.ceiling!) ? 'ceiling' : null;
}

/** Pass the submitted unit, but the corrected value and stored bounds in canonical units. */
export function correctionOffScale(entry: LabCatalogEntry, unit: string, value: number, low: number | null, high: number | null): boolean {
  return normalizeLabUnit(unit).toLowerCase() === CELLS_PER_UL && offRangeScale(entry, value, low, high);
}

/** The value and both bounds must use the same factor and canonical unit. */
export interface StoredLabRow {
  value: number;
  unit: string;
  referenceLow: number | null;
  referenceHigh: number | null;
}

export function canonicalLabRow(
  entry: LabCatalogEntry,
  row: { value: number; unit: string; referenceLow?: number | null; referenceHigh?: number | null },
): { stored: StoredLabRow; factor: number } | null {
  const canonical = canonicalLabValue(entry, row.value, row.unit);
  if (!canonical || labCountFault(entry, row)) return null;
  const bound = (b: number | null | undefined) => (typeof b === 'number' ? scaleBy(b, canonical.factor) : null);
  return {
    stored: {
      value: canonical.value, unit: canonical.unit,
      referenceLow: bound(row.referenceLow), referenceHigh: bound(row.referenceHigh),
    },
    factor: canonical.factor,
  };
}

export interface LabConversionRow {
  key: string;
  canonical: string;
  /** Lowercase after `normalizeLabUnit`. */
  spelling: string;
  /** Multiply a value in `spelling` by this to reach `canonical`. */
  factor: number;
  /** Set only when the printed name selects the factor (e.g. BUN vs urea). */
  reportedNames?: string[];
}

export const LAB_CONVERSIONS: readonly LabConversionRow[] = LAB_CATALOG.flatMap((entry) =>
  spellingsOf(entry).map((s) => ({ key: entry.key, canonical: entry.unit, ...s })));

export function foldName(name: string): string {
  // Hand-edited names can be numbers or arrays. Migration and merge must read past them.
  if (typeof name !== 'string') return `\u0000${typeof name}`;
  return name.trim().toLowerCase().replace(/[_\s]+/g, ' ');
}

const ENTRY_BY_NAME: ReadonlyMap<string, LabCatalogEntry> = (() => {
  const byName = new Map<string, LabCatalogEntry>();
  for (const entry of LAB_CATALOG) {
    const named = new Map<string, LabCatalogEntry>();
    for (const { names, conversions } of entry.nameConversions ?? []) {
      const merged = { ...entry, conversions: { ...entry.conversions, ...conversions } };
      for (const name of names) named.set(foldName(name), merged);
    }
    for (const name of [entry.key, entry.label, ...entry.aliases]) {
      const folded = foldName(name);
      if (!byName.has(folded)) byName.set(folded, named.get(folded) ?? entry);
    }
  }
  return byName;
})();

export function looseFold(name: string): string {
  return foldName(name).replace(/\b([ap])\.\s?m\.?(?![a-z])/g, '$1m').replace(/[-‐‑–—−(),:/]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Null marks an ambiguous loose name. Exact matches take precedence. */
const ENTRY_BY_LOOSE_NAME: ReadonlyMap<string, LabCatalogEntry | null> = (() => {
  const byLoose = new Map<string, LabCatalogEntry | null>();
  for (const [folded, entry] of ENTRY_BY_NAME) {
    const loose = looseFold(folded);
    const seen = byLoose.get(loose);
    byLoose.set(loose, seen === undefined || seen === entry ? entry : null);
  }
  return byLoose;
})();

/** Even an ambiguous catalogue name must never fall through to a core test. */
export function isLooseCatalogueName(loose: string): boolean {
  return ENTRY_BY_LOOSE_NAME.has(loose);
}

export function resolveLabCatalogEntry(reportedName: string): LabCatalogEntry | undefined {
  return ENTRY_BY_NAME.get(foldName(reportedName)) ?? ENTRY_BY_LOOSE_NAME.get(looseFold(reportedName)) ?? undefined;
}

const SHARE_OF_COUNT: ReadonlyMap<string, LabCatalogEntry> = new Map(shareEntries().map((e) => [e.shareOf!, e]));

// Keep the printed name's own factor (BUN) unless the unit identifies a share.
// File the count and its share in separate slots.
export function labNameForUnit(name: string, unit: string): string {
  const share = SHARE_OF_COUNT.get(resolveLabCatalogEntry(name)?.key ?? '');
  return share && canonicalLabValue(share, 0, unit) !== null ? share.key : name;
}

export function labTestLabel(name: string): string {
  return Object.prototype.hasOwnProperty.call(METRIC_LABELS, name) ? METRIC_LABELS[name]
    : resolveLabCatalogEntry(name)?.label ?? name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** Use the same slot key at write, merge and read time. */
export function labSlotKey(name: string): string {
  return resolveLabCatalogEntry(name)?.key ?? foldName(name);
}

/** These words alone do not identify a test in feedback or Sentry reports. */
const GENERIC_NAME_WORDS = new Set([
  'total', 'free', 'blood', 'red', 'white', 'cell', 'cells', 'count', 'mean', 'volume', 'packed',
  'corpuscular', 'serum', 'acid', 'high', 'sensitivity', 'rate', 'sed', 'distribution', 'width',
  'binding', 'sex', 'hormone', 'stimulating', 'estimated', 'morning', 'adjusted', 'corrected',
  'saturation', 'ratio', 'protein',
  'like', 'random', 'direct', 'active', 'factor', 'growth', 'capacity', 'calculated', 'anti',
  'antibodies', 'inorganic', 'conjugated', 'non',
  'absolute', 'abs', 'average', 'beta', 'brain', 'carbon', 'cardiac', 'combined', 'dioxide', 'gap', 'human',
  'immature', 'index', 'indirect', 'intact', 'ionised', 'ionized', 'nucleated', 'percent', 'pro', 'receptor',
  'reverse', 'soluble', 'terminal', 'tissue', 'type', 'unconjugated', 'unsaturated', 'uptake',
  'evening', 'midnight',
  'pct', 'per',
]);

/** Short names like "gt" also occur in markup such as &gt;. */
const SHORT_NAME_WORDS = new Set(['na', 'gt', 'hs', 'am', 'pm', 'oh', 'sat', 'ab', 'sd']);

/** Fold Lp(a) as one name before tokenizing either side. */
export function foldLpa(text: string): string {
  return text.toLowerCase().replace(/lp\s*\(\s*a\s*\)/g, 'lpa');
}

/** Feedback uses 2 to catch short names like BP. Sentry uses 3 so mg stays a unit. */
export function metricNameWords(minLength: number): string[] {
  return [...new Set(
    [
      ...Object.keys(METRIC_LABELS),
      ...Object.values(METRIC_LABELS),
      ...LAB_CATALOG.flatMap((entry) => [entry.key, entry.label, ...entry.aliases]),
    ]
      .flatMap((name) => foldLpa(name).match(/[a-z0-9]+/g) ?? [])
      .filter((word) => word.length >= minLength && !/^\d+$/.test(word)
        && !GENERIC_NAME_WORDS.has(word) && !SHORT_NAME_WORDS.has(word)),
  )].sort();
}

/** Unit vocabulary for redaction; omits `unitAliases` like "ratio" and "fraction" that are common English. */
export const CATALOG_UNITS: readonly string[] = [...new Set([
  ...Object.values(UNIT_DEFS).flatMap((def) => [def.canonical, def.label.si, def.label.conventional]),
  ...LAB_CATALOG.map((entry) => entry.unit).filter((unit) => unit !== 'ratio'),
])].sort();
