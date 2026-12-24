import React, { useCallback, useState, useMemo } from 'react';
import type { TopicLayout } from '@roadmap/health-core/plan-sections';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { GuideLink } from './GuideLink';
import { FeedbackForm } from './FeedbackForm';
import type { AlcoholQuestion } from './AlcoholQuestion';
import { DoctorVisitReport, type ReportReader } from './DoctorVisitReport';
import { type OpenEvidence } from './PlanCards';
import { pdfBox, PlanPdf, storagePulse, useEmailCaptureState, usePlanPrint } from './PlanPdf';
export interface PlanView {
  layout?: TopicLayout;
  planned: boolean;
  alcoholQuestion?: AlcoholQuestion;
  // Provide the open reasons as OpenEvidenceContext.
  evidence: OpenEvidence;
  // The email box or Save as PDF.
  pdf: React.ReactNode;
  foot: React.ReactNode;
  // The guest has their PDF, so the storage card may pulse.
  attention: boolean;
  // Rendered hidden only while getReportHtml copies it for Save as PDF.
  report: React.ReactNode;
}

function PrivacyLink() {
  return (
    <div className="privacy-notice-link">
      <a href="https://drstanfield.com/pages/connector-privacy" target="_blank" rel="noopener">
        How your health data is handled
      </a>
    </div>
  );
}

const DISCLAIMER = 'This tool is for educational purposes only and is not a substitute for professional medical advice. '
  + 'Always consult with your healthcare provider before making any health decisions. '
  + "Suggestions are based on published guidelines and Dr Brad's views, and may not apply to your individual situation.";

interface PlanViewOptions {
  layout?: PlanView['layout'];
  planned: boolean;
  knownMinor: boolean;
  // The erase the screen shows. The PDF window and open reasons belong to this record.
  shownErase: string;
  readReport?: ReportReader;
  hasUnsavedLongitudinal?: boolean;
  onSaveLongitudinal?: () => Promise<unknown>;
  showEmailCapture?: boolean;
  connected?: boolean;
  knownEmail?: boolean;
  formStage?: number;
  alcoholQuestion?: AlcoholQuestion;
}

export function usePlanView({ layout, planned, knownMinor, shownErase, readReport, hasUnsavedLongitudinal, onSaveLongitudinal, showEmailCapture, connected, knownEmail, formStage, alcoholQuestion }: PlanViewOptions): PlanView {
  const { print, handlePrint, forget } = usePlanPrint(planned, hasUnsavedLongitudinal, onSaveLongitudinal);

  const capture = useEmailCaptureState();

  // Never ask a known minor for an email. Either box joins the mailing list.
  const adult = planned && !knownMinor;
  const pdfMode = pdfBox({ connected, knownEmail, planned, adult, emailCapture: !!showEmailCapture && adult, state: capture.state, gateSkipped: capture.gateSkipped, shopify: SHOPIFY_SURFACE });
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set<string>());
  const toggleEvidence = useCallback((key: string) => setOpened(was => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  const evidence = useMemo(() => ({ opened, toggle: toggleEvidence }), [opened, toggleEvidence]);
  // Reset on every erase shown, even after a failed write or a re-read from another device.
  // Remount the PDF box so the typed address and its error go with the erased record.
  const [erase, setErase] = useState(shownErase);
  if (erase !== shownErase) {
    setErase(shownErase);
    forget();
    setOpened(new Set<string>());
    capture.reset();
  }

  const attention = storagePulse({ connected, knownEmail, shopify: SHOPIFY_SURFACE, state: capture.state, gateSkipped: capture.gateSkipped, knownMinor, pdfOpened: print.opened });

  const report = planned && print.phase === 'drawing' && (
    <DoctorVisitReport read={readReport} disclaimer={<><strong>Disclaimer:</strong> {DISCLAIMER}</>}>
      <PrivacyLink/>
    </DoctorVisitReport>
  );
  const pdf = (
    <PlanPdf key={shownErase} mode={pdfMode} formStage={formStage} capture={capture}
             print={print} onPrint={handlePrint} onCapturePrint={() => handlePrint('capture')}/>
  );
  const foot = <PlanFoot planned={planned}/>;

  return { layout, planned, alcoholQuestion, evidence, pdf, foot, attention, report };
}

function PlanFoot({ planned }: { planned: boolean }) {
  return (
    <div className="mh-foot">
      {planned && (
        <div className="health-disclaimer">
          <strong>Disclaimer:</strong> {DISCLAIMER}
        </div>
      )}

      {planned && SHOPIFY_SURFACE && <FeedbackForm />}

      <GuideLink />

      {planned && <PrivacyLink/>}
    </div>
  );
}
