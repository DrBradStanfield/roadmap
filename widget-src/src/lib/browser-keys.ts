import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';

export const PLAN_READY_SEEN_KEY = 'hr_plan_ready_seen';
export const UNIT_OVERRIDES_KEY = 'health_roadmap_unit_overrides';
export const STORAGE_CTA_SEEN_KEY = 'hr_storage_cta_seen';
export const AUTO_ENROL_BLOCKED_KEY = 'hr_reminders_autoenrol_blocked';
export const ENROL_NOTICE_KEY = 'hr_reminders_notice';
export const NEWSLETTER_SHOWN_KEY = 'hr_newsletter_shown';
export const BYOK_KEY = 'hr_anthropic_key';
export const DROPBOX_PKCE_KEY = 'health_roadmap_dropbox_pkce';
export const GUEST_SESSION_KEY = 'health_roadmap_guest_session';
export const OWED_KEY = 'hr_reminders_cancel_owed';
export const VISITOR_ID_KEY = 'hr_vid';
export const EVENT_PREFIX = 'hr_pe_';
export const MIRROR_KEY = 'health_roadmap_data';
export const AUTH_KEY = 'health_roadmap_authenticated';
export const UNIT_PREF_KEY = 'health_roadmap_unit_system';
export const BACKEND_KEY = 'health_roadmap_backend';
export const DOC_KEY_PREFIX = 'health_roadmap_doc_v2:';
export const BT_TIMELINE_DRAFT_KEY = 'health_roadmap_bt_timeline_draft';
export const VITALS_DRAFT_KEY = 'health_roadmap_vitals_draft';
export const DRAFT_KEYS = [BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY] as const;
// One page's own draft of a grid: `page` is random for each mounted grid, and the entry reads as the grid's own key
// does. With no page, the prefix of them all. This release clears them and writes none (US-11 AC17a).
export const pageDraftKey = (grid: string, page = ''): string => `${grid}:${page}`;
export const LPA_CHECK_KEPT_KEY = 'health_roadmap_lpa_check_kept';
export const IDENTITY_DAY_KEY = 'hr_cloud_identity_day_';
export const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
export const CLEARED_ERASE_KEY = 'health_roadmap_cleared_erase';
export const DEVICE_ID_KEY = 'health_roadmap_device_id';
export const PENDING_MIRROR_KEY = 'health_roadmap_pending_cloud_sync';
export const LIFTED_REVISION_KEY = 'health_roadmap_lifted_revision';
export const DRIVE_CONFIG_KEY = 'health_roadmap_gdrive';
export const DRIVE_TOKENS_KEY = 'health_roadmap_gdrive_tokens';
export const DRIVE_PKCE_KEY = 'health_roadmap_gdrive_pkce';
export const DROPBOX_TOKEN_KEY = 'health_roadmap_dropbox_tokens';
export const DROPBOX_CONFIG_KEY = 'health_roadmap_dropbox';
export const GITHUB_CONFIG_KEY = 'health_roadmap_github';
export const WEBDAV_CONFIG_KEY = 'health_roadmap_selfhost';
const FILE_KEY = 'health_roadmap_file_v2';
export const NAMED_FILE_PREFIX = 'health_roadmap_file_v2:';
export const LOG_OFF_SIGNAL_KEY = 'health_roadmap_log_off_signal';
export const LOCAL_ERASE_GENERATION_KEY = 'health_roadmap_local_erase_generation';
export const SWITCH_HOLD_KEY = 'hr_reminders_switch_cancelled';

export function fileKey(fileName: string): string {
  return fileName === ROADMAP_FILE_NAME ? FILE_KEY : NAMED_FILE_PREFIX + fileName;
}
export function versionKey(fileName: string): string {
  return `${fileKey(fileName)}_rev`;
}

export const SIGN_IN_KEYS = [DRIVE_CONFIG_KEY, DRIVE_TOKENS_KEY, DROPBOX_CONFIG_KEY, DROPBOX_TOKEN_KEY, GITHUB_CONFIG_KEY, WEBDAV_CONFIG_KEY] as const;
export const RESET_KEYS = [
  DEVICE_ID_KEY, VISITOR_ID_KEY, UNIT_PREF_KEY, UNIT_OVERRIDES_KEY, PLAN_READY_SEEN_KEY,
  STORAGE_CTA_SEEN_KEY, AUTO_ENROL_BLOCKED_KEY, BYOK_KEY,
];

export const browserKeys = {
  local: {
    clear: [
      ...SIGN_IN_KEYS, ...RESET_KEYS, FILE_KEY, versionKey(ROADMAP_FILE_NAME), BACKEND_KEY, MIRROR_KEY,
      CLEARED_ERASE_KEY, PENDING_MIRROR_KEY, LIFTED_REVISION_KEY, AUTH_KEY, GUEST_SESSION_KEY, OWED_KEY,
      BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY, LPA_CHECK_KEPT_KEY,
    ],
    clearPrefixes: [NAMED_FILE_PREFIX, IDENTITY_DAY_KEY, DOC_KEY_PREFIX, ...DRAFT_KEYS.map(grid => pageDraftKey(grid))],
    clearLast: LOG_OFF_SIGNAL_KEY,
    keep: {
      [LOG_OFF_ID_KEY]: 'Identifies the current sign-in generation',
      [LOCAL_ERASE_GENERATION_KEY]: 'Identifies the current erase generation',
      [SWITCH_HOLD_KEY]: 'Holds reminders until enrolment completes (US-17 AC12)',
    },
  },
  session: {
    clear: [DRIVE_PKCE_KEY, DROPBOX_PKCE_KEY, ENROL_NOTICE_KEY, NEWSLETTER_SHOWN_KEY],
    clearPrefixes: [EVENT_PREFIX],
  },
} as const;
