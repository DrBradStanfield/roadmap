import {
  GLP1_DRUGS,
  STATIN_DRUGS,
  canIncreaseDose,
  getStatinDoses,
  shouldSuggestSwitch,
  canIncreaseGlp1Dose,
  shouldSuggestGlp1Switch,
  type MedicationInputs,
} from './types';
import { isTakingDrug } from './history-change';

/** Uses hasOwnProperty.call instead of Object.hasOwn for iOS WebKit < 15.4. */
function listed(drugs: object, drug: string | undefined): boolean {
  return !!drug && Object.prototype.hasOwnProperty.call(drugs, drug);
}

function escalationOpen(escalation: 'increase' | 'switch' | null, answer: string | undefined): boolean {
  return escalation !== null && (!answer || answer === 'not_yet');
}

/** Maps to plan card id `weight-med-<step>`. */
export type WeightStep = 'glp1' | 'glp1-dose' | 'glp1-increase' | 'glp1-switch' | 'sglt2i';

// The form and plan must open the same steps while the trigger is on.
// Only a listed GLP-1 or statin can hold the cascade at a missing dose.
export interface WeightCascade {
  /** Possible GLP-1 step up, even after it is answered. */
  escalation: 'increase' | 'switch' | null;
  /** Reached means open, even if already answered. */
  sglt2iReached: boolean;
  /** At most one current suggestion. Empty once all steps are answered. */
  suggest: WeightStep[];
}

export function weightCascade(meds: MedicationInputs): WeightCascade {
  const glp1 = meds.glp1;
  const glp1Drug = glp1?.drug;
  const glp1Answered = !!glp1Drug && glp1Drug !== 'none';
  const onOther = glp1Drug === 'other';
  const onGlp1 = isTakingDrug(glp1Drug) && !onOther;
  const dose = glp1?.dose ?? null;
  const doseMissing = onGlp1 && dose === null && listed(GLP1_DRUGS, glp1Drug);
  const canIncrease = onGlp1 && canIncreaseGlp1Dose(glp1Drug, dose);
  const shouldSwitch = onOther || (onGlp1 && shouldSuggestGlp1Switch(glp1Drug, dose));
  const escalation = canIncrease ? 'increase' : shouldSwitch ? 'switch' : null;
  const escalating = escalationOpen(escalation, meds.glp1Escalation);

  const sglt2iReached = glp1Answered && !escalating && !doseMissing;
  const sglt2iAnswered = !!meds.sglt2i?.drug && meds.sglt2i.drug !== 'none';

  const step: WeightStep | null = !glp1Answered ? 'glp1'
    : doseMissing ? 'glp1-dose'
    : escalating ? (escalation === 'increase' ? 'glp1-increase' : 'glp1-switch')
    : !sglt2iAnswered ? 'sglt2i'
    : null;
  return { escalation, sglt2iReached, suggest: step ? [step] : [] };
}

/** Maps to plan card id `med-<step>`. */
export type LipidStep = 'statin' | 'ezetimibe' | 'bempedoic-acid' | 'statin-dose' | 'statin-increase' | 'statin-switch' | 'pcsk9i';

export interface LipidCascade {
  ezetimibeReached: boolean;
  bempedoicAcidReached: boolean;
  /** Possible statin step up, even after it is answered. Null until ezetimibe is answered. */
  escalation: 'increase' | 'switch' | null;
  pcsk9iReached: boolean;
  /** Current suggestions in plan order. Empty once all open steps are answered. */
  suggest: LipidStep[];
}

const answered = (value: string | undefined) => !!value && value !== 'no' && value !== 'not_yet';
// With statin intolerance, 'no' means declined or stopped and moves the cascade on.
const settled = (value: string | undefined) => !!value && value !== 'not_yet';

export function ezetimibeStatus(meds: MedicationInputs) {
  return meds.bempedoicAcid === 'bempedoic_acid_ezetimibe' ? 'yes' : meds.ezetimibe;
}

// For statin intolerance, Dr Brad puts PCSK9i first, then ezetimibe, then bempedoic acid.
// Ezetimibe has little evidence as a sole agent.
export function lipidCascade(meds: MedicationInputs): LipidCascade {
  const ezetimibe = ezetimibeStatus(meds);
  const statin = meds.statin;
  const statinDrug = statin?.drug;
  // Legacy values like 'tier_1' must keep the statin step open.
  const ezetimibeAnswered = answered(ezetimibe);
  // What follows ezetimibe is not decided for a statin with no listed doses, so its statin step stays open.
  const onStatin = listed(STATIN_DRUGS, statinDrug) && (!ezetimibeAnswered || getStatinDoses(statinDrug ?? '').length > 0);
  const intolerant = statinDrug === 'not_tolerated';
  const pcsk9iAnswered = settled(meds.pcsk9i);

  const dose = statin?.dose ?? null;
  const doseMissing = onStatin && dose === null;
  const escalation = !ezetimibeAnswered || !onStatin ? null
    : canIncreaseDose(statinDrug, dose) ? 'increase'
    : shouldSuggestSwitch(statinDrug, dose) ? 'switch'
    : null;
  const escalating = escalationOpen(escalation, meds.statinEscalation);

  const ezetimibeReached = onStatin || (intolerant && pcsk9iAnswered);
  const pcsk9iReached = intolerant || (onStatin && ezetimibeAnswered && !escalating && !doseMissing);
  const bempedoicAcidReached = intolerant && pcsk9iAnswered && settled(ezetimibe);
  const b = meds.bempedoicAcid;

  const suggest: LipidStep[] = [];
  if (!onStatin && !intolerant) suggest.push('statin');
  else if (intolerant) {
    if (!pcsk9iAnswered) suggest.push('pcsk9i');
    else if (!settled(ezetimibe)) suggest.push('ezetimibe');
    else if (bempedoicAcidReached && (!b || b === 'not_yet' || b === 'none')) suggest.push('bempedoic-acid');
  } else if (!ezetimibeAnswered) suggest.push('ezetimibe');
  else if (escalating) suggest.push(escalation === 'increase' ? 'statin-increase' : 'statin-switch');
  else if (doseMissing) suggest.push('statin-dose');
  else if (!answered(meds.pcsk9i)) suggest.push('pcsk9i');
  return { ezetimibeReached, bempedoicAcidReached, escalation, pcsk9iReached, suggest };
}
