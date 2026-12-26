import { expect, it, vi } from 'vitest';
import { PER_ACTION_EVENT_NAMES, PRODUCT_EVENT_NAMES, UPLOAD_OUTCOME_KEYS, UPLOAD_REVIEW_KEYS } from '../../packages/health-core/src/product-events';
import { LIMIT_TEST_WORDS } from '../../packages/health-core/src/lab-extraction';
import { parseProductEvent, productEventSchema, SERVER_VISITOR_ID } from './product-events.server';

vi.mock('@sentry/react-router', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: null }));

const visitorId = '5f0e3e9a-6c1f-4b1a-9a3e-2d4c8b7a6f5e';
const eventName = 'drive_reconnect_check';
const outcomes = ['ok', 'missing', 'failed', 'skipped', 'incomplete'];

it.each(['pdf_email_submitted', 'pdf_window_opened'])('US-79 accepts %s from a browser by name alone', (eventName) => {
  const event = { eventName, visitorId };
  expect(PRODUCT_EVENT_NAMES).toContain(eventName);
  expect(parseProductEvent(event)).toEqual(event);
  expect(parseProductEvent({ ...event, visitorId: SERVER_VISITOR_ID })).toBeNull();
});

it.each(['pdf_email_submitted', 'pdf_window_opened'])('US-79 keeps no extra field on %s', (eventName) => {
  const event = { eventName, visitorId };
  for (const extra of [{ email: 'test@example.com' }, { value: 5.5 }, { count: 1 }, { provider: 'dropbox' }]) {
    expect(parseProductEvent({ ...event, metadata: extra })).toBeNull();
    // A stray top-level field is dropped, never stored.
    expect(parseProductEvent({ ...event, ...extra })).toEqual(event);
  }
});

it('US-09 AC78 counts each Drive check with only its outcome', () => {
  expect(PER_ACTION_EVENT_NAMES).toContain(eventName);
  const event = { visitorId, eventName };
  for (const outcome of outcomes) {
    const row = { ...event, metadata: { outcome } };
    expect(parseProductEvent(row)).toEqual(row);
    for (const extra of [{ fileId: 'synthetic' }, { accountId: 'synthetic' }, { value: 5.5 }, { count: 1 }, { provider: 'google-drive' }, { reason: 'other' }]) {
      expect(parseProductEvent({ ...event, metadata: { outcome, ...extra } })).toBeNull();
    }
  }
  const idShaped = 'f3b1c2d4-0000-4000-8000-1234567890ab';
  for (const metadata of [undefined, {}, { outcome: 'synthetic' }, { outcome: idShaped }, { outcome: 'free text' }, { outcome: '5.5' }, { outcome: ['ok'] }, { outcome: 'refused' }, { outcome: 'landed' }, { outcome: 1 }]) {
    expect(parseProductEvent({ ...event, metadata })).toBeNull();
  }
});

// US-62 AC1. Pin the accepted keys for each existing event before moving the rules.
// Each probe adds one key to a valid row or removes a key from it.
const base: Record<string, Record<string, unknown>> = {
  inbox_read: { count: 1 }, inbox_saved: { count: 1 },
  tool_opened: { device: 'phone' }, onboarding_step: { step: 'birth' },
  signin_opened: { placement: 'top_bar' }, upload_labs_opened: { placement: 'weight' },
  us_product_shown: { product: 'sleep' }, us_product_link_clicked: { product: 'sleep' },
  measurement_added: { measure: 'waist' }, save_retry: { trigger: 'online', outcome: 'landed' },
  upload_review: { saved: 1 }, reminder_cancel_many: { provider: 'dropbox', count: 2 },
  cloud_identity_read: { provider: 'dropbox', grant: 'refreshable', outcome: 'ok' },
  drive_record_copies: { outcome: 'incomplete' }, measurement_refused: { refusal: 'invalid-value' },
};
const fields = {
  provider: 'dropbox', count: 2, tool: 'read_record', client: 'other', outcome: 'ok',
  grant: 'refreshable', tokenReply: 'no_id', owned: '1', notOwned: '1', trigger: 'online',
  route: 'dropbox', phase: 'extract', files: '1', fromNudge: true, placement: 'header',
  device: 'phone', step: 'birth', backend: 'local', key: 'wbc', unit: 'mg/dL', from: 'mg/dL',
  answer: 'keep', metric: 'weight', refusal: 'invalid-value', field: 'sex', choice: 'shown',
  moved: 1, folded: 1, keptApart: 1, product: 'sleep', measure: 'waist', limitUngradedTests: [LIMIT_TEST_WORDS[0]],
  screeningsSaved: 1,
  ...Object.fromEntries([...UPLOAD_OUTCOME_KEYS, ...UPLOAD_REVIEW_KEYS].map(key => [key, 1])),
};

it('US-62 AC1 replays every browser metadata key against every existing event', () => {
  const rows: Record<string, string[]> = {};
  for (const name of PRODUCT_EVENT_NAMES as readonly string[]) {
    if (name === eventName) continue;
    const seed = base[name] ?? {};
    const accepts = (metadata: object) => productEventSchema.safeParse({ eventName: name, visitorId, metadata }).success;
    expect(accepts(seed), name).toBe(true);
    const keys = Object.entries(fields).filter(([key, value]) => accepts({ ...seed, [key]: value })).map(([key]) => key);
    for (const key of Object.keys(seed)) {
      const rest = { ...seed };
      delete rest[key];
      if (!accepts(rest)) keys.push('requires ' + key);
    }
    (rows[keys.join(' ')] ??= []).push(name);
  }
  expect(rows).toMatchInlineSnapshot(`
    {
      "": [
        "inbox_enabled",
        "blood_test_moved",
        "value_removed",
        "chat_panel_shown",
        "pdf_email_submitted",
        "pdf_window_opened",
        "chat_question_archived",
        "alcohol_question_answered",
        "onboarding_done",
        "apple_health_history_opened",
        "plan_ready_shown",
        "plan_ready_dismissed",
        "waist_widget_viewed",
        "waist_widget_saved",
        "bp_widget_viewed",
        "bp_widget_saved",
        "suggestion_opened",
        "supplement_ticked",
      ],
      "answer": [
        "lpa_check_answered",
      ],
      "count": [
        "record_unreadable_kept",
      ],
      "count requires count": [
        "inbox_read",
      ],
      "count screeningsSaved screeningsOffered requires count": [
        "inbox_saved",
      ],
      "device requires device": [
        "tool_opened",
      ],
      "field choice": [
        "chat_profile_edit",
      ],
      "limitUngradedTests picked withValues screeningsOffered documentOnly noValues openFailed tooLarge truncated serverError limitError refused tooLong valuesDropped docx picturesOnly undatedPrevious unitsGuessed unitsRefused valuesLimit valuesLimitUngraded cancelled known failedFinal firstReadSeconds": [
        "upload_outcome",
      ],
      "measure requires measure": [
        "measurement_added",
      ],
      "metric refusal": [
        "measurement_refused",
      ],
      "moved folded keptApart": [
        "blood_tests_unified",
      ],
      "placement": [
        "guide_opened",
      ],
      "product requires product": [
        "us_product_shown",
        "us_product_link_clicked",
      ],
      "provider": [
        "cloud_connect_cancelled",
      ],
      "provider count requires provider requires count": [
        "reminder_cancel_many",
      ],
      "provider count tool client outcome route phase files fromNudge backend": [
        "mcp_tool_call",
      ],
      "provider count tool client route phase files fromNudge backend": [
        "results_viewed",
        "medication_history_viewed",
        "upload_started",
        "upload_extract_failed",
        "cloud_connect_started",
        "cloud_connect_success",
        "cloud_connect_refused",
        "correction_made",
        "reminder_optin",
        "reminder_optout",
        "reminder_sent",
        "chat_opened",
        "chat_thinking_opened",
        "subscription_action_confirmed",
        "remote_change_applied",
        "lab_rows_viewed",
        "lab_row_added",
        "report_email_sent",
        "report_email_bounced",
        "report_email_complained",
        "report_email_clicked",
        "reminder_email_clicked",
        "email_landing_empty",
        "email_landing_link_copied",
        "pdf_window_blocked",
        "mcp_connect",
        "mcp_authorize_shown",
        "mcp_authorize_refused",
        "mcp_consent_posted",
        "mcp_connect_failed",
        "mcp_import",
      ],
      "provider count tool client route phase files fromNudge backend key unit": [
        "lab_unit_refused",
      ],
      "provider count tool client route phase files fromNudge backend screeningsSaved": [
        "upload_saved",
      ],
      "provider outcome grant tokenReply requires provider requires grant requires outcome": [
        "cloud_identity_read",
      ],
      "requires outcome": [
        "drive_record_copies",
      ],
      "requires placement": [
        "signin_opened",
        "upload_labs_opened",
      ],
      "step requires step": [
        "onboarding_step",
      ],
      "sure unsure notSaved showAll notSavedOpened changedSure changedUnsure saved requires saved": [
        "upload_review",
      ],
      "trigger requires trigger requires outcome": [
        "save_retry",
      ],
      "unit from": [
        "lpa_unit_selected",
      ],
    }
  `);
});

it('US-81 AC8 counts each Apple Health history open by name alone', () => {
  const eventName = 'apple_health_history_opened';
  expect(PER_ACTION_EVENT_NAMES).toContain(eventName);
  expect(parseProductEvent({ visitorId, eventName })).toEqual({ visitorId, eventName });
  expect(parseProductEvent({ visitorId, eventName, metadata: { measure: 'steps' } })).toBeNull();
  expect(parseProductEvent({ visitorId, eventName, metadata: { value: 1 } })).toBeNull();
});

it.each(['inbox_enabled', 'inbox_read', 'inbox_saved'])('US-82 accepts only the declared metadata for %s', eventName => {
  const event = { visitorId, eventName };
  const counted = eventName !== 'inbox_enabled';
  expect(PER_ACTION_EVENT_NAMES).toContain(eventName);
  expect(!!parseProductEvent(event)).toBe(!counted);
  expect(!!parseProductEvent({ ...event, metadata: { count: 1 } })).toBe(counted);
  expect(parseProductEvent({ ...event, metadata: { count: 1, provider: 'dropbox' } })).toBeNull();
});
