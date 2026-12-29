import { useCallback, useState, type Dispatch, type MouseEvent, type SetStateAction } from 'react';
import type { FormStage } from '@roadmap/health-core/mappings';
import type { PanelOnboarding } from '../hooks/useOnboarding';
import { BloodTestTimeline } from './BloodTestTimeline';
import { AdditionalLabRows } from './AdditionalLabRows';
import type { useMoveTest } from './MoveTestPanel';
import { StartingInfoVitals } from './StartingInfoVitals';
import type { InputPanelProps } from './InputPanel';

type MyDataTableProps = Pick<InputPanelProps,
  'vitalsHistory' | 'unitSystem' | 'onSaveBloodTestBatch' | 'onCorrectValue' | 'unitOverrides'
  | 'onToggleFieldUnit' | 'startUnitOf' | 'vitalsPrefillRef' | 'vitalsFlushRef' | 'bloodTestHistory' | 'onUnitSwitch'
  | 'isSavingLongitudinal' | 'setShowUploadModal' | 'hasApiResponse' | 'bloodTestFlushRef'
  | 'bloodTestPrefillRef' | 'labValues'> & {
  addTest: React.ReactNode;
  tableShown: boolean;
  asksLpa: boolean;
  showTable: (shown: boolean) => void;
  move: ReturnType<typeof useMoveTest>;
  setDraftedVitals: Dispatch<SetStateAction<boolean>>;
  setDraftedBlood: Dispatch<SetStateAction<boolean>>;
  formStage: FormStage;
  answered: PanelOnboarding['answered'];
  rested: PanelOnboarding['rested'];
  weightRef: (el: HTMLInputElement | null) => void;
  weightInProfile: boolean;
};

export function MyDataTable({
  tableShown, asksLpa, showTable, move, setDraftedVitals, setDraftedBlood, formStage, answered, rested, weightRef, weightInProfile,
  vitalsHistory, unitSystem, onSaveBloodTestBatch, onCorrectValue, unitOverrides,
  onToggleFieldUnit, startUnitOf, vitalsPrefillRef, vitalsFlushRef, bloodTestHistory, onUnitSwitch,
  isSavingLongitudinal, setShowUploadModal, hasApiResponse, bloodTestFlushRef,
  bloodTestPrefillRef, labValues, addTest,
}: MyDataTableProps) {
  const onUploadClick = useCallback((e: MouseEvent<HTMLButtonElement>) => setShowUploadModal?.({ opener: e.currentTarget }), [setShowUploadModal]);
  // Keep saved days mounted when hidden so an editor left open still saves.
  const [drawSaved, setDrawSaved] = useState(tableShown);
  if (tableShown && !drawSaved) setDrawSaved(true);
  const renderVitalsMatrix = () => (
    <section className="health-section">
      <StartingInfoVitals
        vitalsHistory={vitalsHistory}
        unitSystem={unitSystem}
        onSave={onSaveBloodTestBatch}
        onCorrectValue={onCorrectValue}
        onHoldsText={setDraftedVitals}
        formStage={formStage}
        onWeightAnswered={answered && (past => answered(past ? null : 'weightKg'))} weightRef={weightRef} rested={rested}
        withoutWeight={weightInProfile}
        unitOverrides={unitOverrides}
        onToggleFieldUnit={onToggleFieldUnit} startUnitOf={startUnitOf}
        prefillRef={vitalsPrefillRef}
        flushRef={vitalsFlushRef}
        drawSaved={drawSaved}
      />
    </section>
  );

  const renderBloodTests = () => (
    <BloodTestTimeline
      bloodTestHistory={bloodTestHistory}
      unitSystem={unitSystem}
      unitOverrides={unitOverrides}
      onToggleFieldUnit={onToggleFieldUnit} startUnitOf={startUnitOf} onUnitSwitch={onUnitSwitch}
      onSaveBatch={onSaveBloodTestBatch}
      onCorrectValue={onCorrectValue}
      move={move.headers}
      onHoldsText={setDraftedBlood}
      isSaving={isSavingLongitudinal}
      onUploadClick={setShowUploadModal ? onUploadClick : undefined}
      hasApiResponse={hasApiResponse}
      flushRef={bloodTestFlushRef}
      prefillRef={bloodTestPrefillRef}
      drawSaved={drawSaved}
      asksLpa={asksLpa}
    />
  );

  return (
    <div className="md-table" hidden={!tableShown}>
      <button type="button" className="md-back md-table-back" onClick={() => showTable(false)}>‹ Show as rows</button>
      {renderVitalsMatrix()}
      {renderBloodTests()}
      {move.panel}
      <AdditionalLabRows addTest={addTest} labValues={labValues} onCorrect={onCorrectValue} move={move.headers}/>
    </div>
  );
}
