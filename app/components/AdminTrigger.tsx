import type { ReactNode } from "react";
import { useFormAction, useNavigation, useSubmit } from "react-router";

// Only a POST may start the job. Rendering the page must do nothing.
export function AdminTrigger({ heading, blurb, idleLabel, busyLabel, children }: {
  heading: string;
  blurb: ReactNode;
  idleLabel: string;
  busyLabel: string;
  children?: ReactNode;
}) {
  const action = useFormAction();
  const { formMethod, formAction } = useNavigation();
  const running = formMethod === "POST" && formAction === action;
  const submit = useSubmit();

  return (
    <s-page heading={heading}>
      <s-section>
        <s-stack gap="base">
          <s-paragraph>{blurb}</s-paragraph>
          <s-button
            variant="primary"
            disabled={running}
            onClick={() => submit(new FormData(), { method: "post", action })}
          >
            {running ? busyLabel : idleLabel}
          </s-button>
          {!running && children}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export function TriggerOutcome({ result, successHeading, errorHeading }: {
  result: { ok: boolean; startedAt: string; completedAt: string; errorMessage?: unknown } | undefined;
  successHeading: string;
  errorHeading: string;
}) {
  if (!result) return null;
  return (
    <>
      <s-banner tone={result.ok ? "success" : "critical"} heading={result.ok ? successHeading : errorHeading}>
        <s-paragraph>
          {result.ok
            ? `Started: ${result.startedAt} · Completed: ${result.completedAt}`
            : ('errorMessage' in result ? String(result.errorMessage) : 'Unknown error')}
        </s-paragraph>
      </s-banner>
      <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12 }}>
        {JSON.stringify(result, null, 2)}
      </pre>
    </>
  );
}
