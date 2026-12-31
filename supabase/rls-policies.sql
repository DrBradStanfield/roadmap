-- Supabase RLS Policies for Health Roadmap Tool
-- Run this in the Supabase SQL Editor (Dashboard > SQL Editor)
--
-- SAFE TO PASTE-RUN IN FULL, ANY TIME. Every statement is idempotent:
--   - Tables/indexes/columns use CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS
--   - Policies and triggers are each preceded by DROP ... IF EXISTS
--   - Constraints use DROP CONSTRAINT IF EXISTS (or a DO-block existence check)
--   - Functions use CREATE OR REPLACE
-- Re-running the whole file is a no-op on already-applied objects and only
-- applies what's missing. This is the canonical way to apply schema changes:
-- edit this file, paste the whole thing into the SQL Editor, run.
--
-- RLS is enforced at the database level. Health data no longer lives here
-- (v2, 2026-06-12). The server uses:
--   - Service key (supabaseAdmin) for ops tables, user creation and both RPCs it calls
--   - Anon key + custom JWT (createUserClient) for a logged-in user's chat rows
-- RLS policies use auth.uid() to scope every query to the authenticated user.
--
-- Known leftovers (US-09 AC33, 2026-11-02): the v1 health schema still exists
-- live, empty. Tables health_measurements, lab_values, medications,
-- medication_history, screenings, supplements, supplement_history,
-- health_documents, reminder_preferences and reminder_log (0 rows), their
-- policies, triggers and functions (correct_measurement,
-- get_latest_measurements, get_latest_measurement_dates and the four trigger
-- functions), the profiles columns sex, birth_year, birth_month, height and
-- unit_system (null on every row), and the v1 reminder columns
-- reminders_global_optout and unsubscribe_token (no code reads them). They
-- are not dropped (never DROP TABLE on Supabase: PostgREST caches OIDs), and
-- this file no longer creates them. The definer functions among them hold no
-- EXECUTE for anon or authenticated (revoked 2026-10-21, US-09 AC26; checked
-- read-only 2026-11-02).

-- ===== Create profiles table =====

CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  shopify_customer_id TEXT,  -- nullable for mobile-only users without Shopify accounts
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ===== Add name and welcome-email columns to profiles =====

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS last_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS welcome_email_sent BOOLEAN DEFAULT FALSE;

-- ===== Trigger: auto-create profile when Supabase Auth user is created =====

CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, shopify_customer_id, email)
  VALUES (
    NEW.id,
    -- User metadata is editable by the account holder; only admins own this link.
    NEW.raw_app_meta_data->>'shopify_customer_id',
    NEW.email
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- ===== Unique constraint on shopify_customer_id =====
-- Ensure shopify_customer_id is nullable (required for guest profiles which have no Shopify account).
-- The CREATE TABLE definition already specifies TEXT (nullable), but an earlier migration may have
-- added NOT NULL. This fixes it. NULLs are allowed by PostgreSQL UNIQUE constraints.
ALTER TABLE profiles ALTER COLUMN shopify_customer_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_shopify_customer_id_unique'
  ) THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_shopify_customer_id_unique
      UNIQUE (shopify_customer_id);
  END IF;
END $$;

-- ===== Drop previous policies =====

DROP POLICY IF EXISTS "Users can read own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;

-- ===== Enable RLS =====

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- ===== Profiles policies =====

CREATE POLICY "Users can read own profile"
  ON profiles FOR SELECT
  USING (id = auth.uid());

-- No write policy: only the service role writes profiles (US-09 AC27). The
-- DROP above removes the old "Users can update own profile" policy.

-- ===== Table grants for authenticated role =====
-- Explicit grants ensure the authenticated role can access tables after DROP/CREATE.
-- Without these, the anon key + custom JWT client silently fails.

-- RLS scopes rows, not columns. Remove the table-wide privileges Supabase grants
-- by default (live 2026-10-21: anon and authenticated held INSERT, UPDATE,
-- DELETE and TRUNCATE; TRUNCATE ignores RLS). Identity links, email, credits
-- and plan are admin-owned (US-09 AC27): no code writes profiles except
-- through the service role, so authenticated keeps SELECT only (getProfile).
REVOKE ALL ON profiles FROM anon, authenticated;
GRANT SELECT ON profiles TO authenticated;

-- ===== Audit logs table =====
-- Tracks all write operations for HIPAA compliance.
-- Inserted by the service-role admin client server-side.
-- Users can read their own logs via RLS SELECT policy.

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,  -- nullable (anonymized after account deletion)
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_user_created ON audit_logs(user_id, created_at DESC);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own audit logs" ON audit_logs;
CREATE POLICY "Users can read own audit logs"
  ON audit_logs FOR SELECT
  USING (user_id = auth.uid());

GRANT SELECT ON audit_logs TO authenticated;

-- ===== Cron lock table =====
-- Coordinates the daily crons (one row per lock name) across Fly.io machines.
-- An atomic UPDATE whose filter admits only a row free to this machine for
-- today (US-28 AC9: seed, an earlier day with no live run, its own failed or
-- dead row, or a run past its stuck limit), then a separate verify SELECT,
-- ensures only one machine runs a day; run_state records how the run ended.
CREATE TABLE IF NOT EXISTS cron_lock (
  lock_name TEXT PRIMARY KEY,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  lock_date TEXT
);

-- 2026-11-11 (US-28, cron lock follow-up, Brad's yes): the run's end, so a
-- finished day is refused to every machine (the one that ran it included) and
-- a live run blocks the next day. run_state: 'running', 'finished' or 'failed';
-- NULL means a legacy row (taken before this column existed), read as finished.
-- No CHECK: old and new code overlap during a rolling deploy; the code validates.
ALTER TABLE cron_lock ADD COLUMN IF NOT EXISTS run_state TEXT;
ALTER TABLE cron_lock ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;
-- Applied to production 2026-11-11 (about 05:54 UTC, after merge be06b043); verified
-- from information_schema: both nullable, no default, RLS on.

-- lock_date is seeded with a sentinel past date (not NULL) because
-- `WHERE lock_date != today` evaluates to NULL on NULL rows (not true), so a
-- NULL seed would silently block lock acquisition.
INSERT INTO cron_lock (lock_name, locked_by, locked_at, lock_date)
VALUES ('reminder_cron', NULL, NULL, '1970-01-01')
ON CONFLICT DO NOTHING;

INSERT INTO cron_lock (lock_name, locked_by, locked_at, lock_date)
VALUES ('trending_cron', NULL, NULL, '1970-01-01')
ON CONFLICT DO NOTHING;

-- Education store (health-tool-edu Fly app) shares this Supabase project, so it
-- needs its OWN trending lock or it would contend with prod for 'trending_cron'
-- and only one store's metafield would be written per day.
INSERT INTO cron_lock (lock_name, locked_by, locked_at, lock_date)
VALUES ('trending_cron_edu', NULL, NULL, '1970-01-01')
ON CONFLICT DO NOTHING;

-- ===== Enable RLS on infrastructure tables =====
-- These tables have no user data and no policies (= zero rows via API).
-- cron_lock: accessed via service role (bypasses RLS)
-- shopify_sessions*: accessed via direct PostgreSQL connection (bypasses RLS)
ALTER TABLE cron_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS shopify_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS shopify_sessions_migrations ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- Chat tables (March 2026)
-- ============================================================

CREATE TABLE IF NOT EXISTS chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Columns added after the original CREATE (CREATE IF NOT EXISTS is a no-op on
-- existing tables, so new columns must be added via ALTER). Applied directly to
-- the live DB; these idempotent statements keep this file in sync.
--  - is_fallback (2026-05-15): true when the LLM call failed/empty and the
--    user-facing fallback message was substituted.
--  - failure_mode / error_detail (2026-06-11): the *cause* of a fallback, so the
--    daily audit email is self-diagnosing instead of requiring a Sentry lookup.
--    failure_mode ∈ {'api-error','empty-response'}; error_detail is the raw error
--    (truncated to 500 chars in the app before insert). Both NULL on success.
--    'refusal' (2026-09-29, US-15 AC14): the model declined; is_fallback stays
--    FALSE and the row holds the fixed refusal line. Free text, no migration.
--    'partial' (2026-11-12, US-15 AC62): a Discord answer cut off part way; the
--    row holds the text that went out, and the dedup never re-serves it.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS is_fallback BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS failure_mode TEXT;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS error_detail TEXT;

CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
  ON chat_conversations (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation
  ON chat_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_user_daily
  ON chat_messages (user_id, created_at DESC) WHERE role = 'user';

ALTER TABLE chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own conversations" ON chat_conversations;
CREATE POLICY "Users can view own conversations"
  ON chat_conversations FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users can create own conversations" ON chat_conversations;
CREATE POLICY "Users can create own conversations"
  ON chat_conversations FOR INSERT WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "Users can update own conversations" ON chat_conversations;
CREATE POLICY "Users can update own conversations"
  ON chat_conversations FOR UPDATE USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users can delete own conversations" ON chat_conversations;
CREATE POLICY "Users can delete own conversations"
  ON chat_conversations FOR DELETE USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can view own messages" ON chat_messages;
CREATE POLICY "Users can view own messages"
  ON chat_messages FOR SELECT USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM chat_conversations
      WHERE chat_conversations.id = chat_messages.conversation_id
        AND chat_conversations.user_id = auth.uid()
    )
  );
DROP POLICY IF EXISTS "Users can create own messages" ON chat_messages;
CREATE POLICY "Users can create own messages"
  ON chat_messages FOR INSERT WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM chat_conversations
      WHERE chat_conversations.id = chat_messages.conversation_id
        AND chat_conversations.user_id = auth.uid()
    )
  );
DROP POLICY IF EXISTS "Users can delete own messages" ON chat_messages;
CREATE POLICY "Users can delete own messages"
  ON chat_messages FOR DELETE USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM chat_conversations
      WHERE chat_conversations.id = chat_messages.conversation_id
        AND chat_conversations.user_id = auth.uid()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON chat_conversations TO authenticated;
GRANT SELECT, INSERT, DELETE ON chat_messages TO authenticated;

-- Discord bot: multi-platform chat support.
-- Discord conversations all reference a single shared bot profile (DISCORD_BOT_PROFILE_ID env var);
-- individual Discord users are tracked via external_id on the conversation.
-- discord_message_id on chat_messages lets reply chains resolve to their conversation
-- in one indexed lookup (see idx_chat_messages_discord_msg_id below).
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'shopify';
ALTER TABLE chat_conversations ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS discord_message_id TEXT;

CREATE INDEX IF NOT EXISTS idx_chat_messages_discord_msg_id
  ON chat_messages (discord_message_id) WHERE discord_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_chat_conversations_platform_external
  ON chat_conversations (platform, external_id) WHERE external_id IS NOT NULL;

-- Profile billing columns (Phase 2 — chat subscription)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS subscription_plan TEXT DEFAULT 'free';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS subscription_id TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;

-- ===== Message credits (chat message packs) =====

-- Credits column on profiles (atomic deduction via CHECK constraint)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS message_credits INTEGER DEFAULT 0
  CHECK (message_credits >= 0);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS subscription_checked_at TIMESTAMPTZ;

-- Transaction audit trail (idempotent via order_id unique index)
CREATE TABLE IF NOT EXISTS message_credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('purchase', 'chat_message', 'refund', 'admin_grant')),
  order_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_tx_order
  ON message_credit_transactions(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_credit_tx_user
  ON message_credit_transactions(user_id, created_at DESC);

ALTER TABLE message_credit_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own credit transactions" ON message_credit_transactions;
CREATE POLICY "Users read own credit transactions"
  ON message_credit_transactions FOR SELECT USING (user_id = auth.uid());

GRANT SELECT ON message_credit_transactions TO authenticated;

-- Atomic credit deduction RPC (prevents race conditions via UPDATE WHERE > 0)
CREATE OR REPLACE FUNCTION deduct_message_credit(target_user_id UUID)
RETURNS INTEGER AS $$
DECLARE new_balance INTEGER;
BEGIN
  UPDATE public.profiles SET message_credits = message_credits - 1
  WHERE id = target_user_id AND message_credits > 0
  RETURNING message_credits INTO new_balance;
  IF NOT FOUND THEN RETURN -1; END IF;
  INSERT INTO public.message_credit_transactions (user_id, amount, balance_after, reason)
  VALUES (target_user_id, -1, new_balance, 'chat_message');
  RETURN new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- EXECUTE is locked down in the closing section of this file.

-- Atomic credit addition RPC (prevents race conditions on concurrent orders)
CREATE OR REPLACE FUNCTION add_message_credits(
  target_user_id UUID, credit_amount INT, shopify_order_id TEXT
) RETURNS INTEGER AS $$
DECLARE new_balance INTEGER;
BEGIN
  UPDATE public.profiles SET message_credits = message_credits + credit_amount
  WHERE id = target_user_id
  RETURNING message_credits INTO new_balance;
  IF NOT FOUND THEN RETURN -1; END IF;
  INSERT INTO public.message_credit_transactions (user_id, amount, balance_after, reason, order_id)
  VALUES (target_user_id, credit_amount, new_balance, 'purchase', shopify_order_id);
  RETURN new_balance;
EXCEPTION WHEN unique_violation THEN RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- EXECUTE is locked down in the closing section of this file.

-- ===== Guest chat sessions =====
-- Ghost profiles support anonymous chat. A minimal profiles row (is_guest=true,
-- everything else null) satisfies the user_id FK on chat_conversations/chat_messages.
-- createUserClient(sessionId) creates a scoped JWT — same RLS as authenticated users.

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS guest_chat_sessions (
  id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  session_token UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  ip_address TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guest_sessions_token ON guest_chat_sessions(session_token);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_ip ON guest_chat_sessions(ip_address);

ALTER TABLE guest_chat_sessions ENABLE ROW LEVEL SECURITY;
-- No policies for anon/authenticated = deny all client access.
-- Session management is server-side only via supabaseAdmin.
-- Chat messages are in chat_conversations/chat_messages (already RLS-protected).

-- ===== A/B Testing tables =====
-- Accessed via service key only (admin dashboard reads, storefront endpoint writes).
-- Storefront writes are HMAC-verified via Shopify app proxy.

CREATE TABLE IF NOT EXISTS ab_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  target TEXT NOT NULL DEFAULT 'heading',
  variants JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Migration: add target column if table already exists
ALTER TABLE ab_tests ADD COLUMN IF NOT EXISTS target TEXT NOT NULL DEFAULT 'heading';

CREATE TABLE IF NOT EXISTS ab_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id UUID NOT NULL REFERENCES ab_tests(id),
  variant_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'conversion')),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (test_id, visitor_id, event_type)
);

CREATE INDEX IF NOT EXISTS idx_ab_events_test_variant ON ab_events(test_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_ab_events_test_type ON ab_events(test_id, event_type);

ALTER TABLE ab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ab_events ENABLE ROW LEVEL SECURITY;

-- Aggregate event counts server-side. Client-side aggregation over .select()
-- silently truncates at PostgREST's default 1000-row limit once a test
-- accumulates enough events, producing wrong dashboard numbers.
CREATE OR REPLACE FUNCTION get_ab_test_counts(p_test_id UUID)
RETURNS TABLE(variant_id TEXT, event_type TEXT, count BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT variant_id, event_type, COUNT(*)::BIGINT
  FROM ab_events
  WHERE test_id = p_test_id
  GROUP BY variant_id, event_type;
$$;

GRANT EXECUTE ON FUNCTION get_ab_test_counts(UUID) TO service_role;

-- ===== chat_match_events (v2 LLM router logging) =====
-- Apply to staging BEFORE deploying Phase A code.
-- Apply to production BEFORE deploying Phase A code to production.
-- Rollback: dropping this table is safe — additive only, no existing tables modified.

CREATE TABLE IF NOT EXISTS chat_match_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id      uuid UNIQUE REFERENCES chat_messages(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES chat_conversations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  message         text NOT NULL,
  router_context  jsonb,
  matched_handles text[] NOT NULL DEFAULT '{}',
  router_version  integer NOT NULL,
  router_latency_ms        integer,
  router_cache_hit         boolean,
  router_input_tokens      integer,
  router_cache_read_tokens integer,
  router_raw      text,
  router_error    text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- (user_id, created_at) for weekly review queries filtered by user
CREATE INDEX IF NOT EXISTS idx_match_events_user_created  ON chat_match_events (user_id, created_at DESC);
-- GIN on matched_handles for "which queries got handle X" lookups
CREATE INDEX IF NOT EXISTS idx_match_events_handles       ON chat_match_events USING GIN (matched_handles);
-- Partial index on failures only — fast error-rate dashboards
CREATE INDEX IF NOT EXISTS idx_match_events_error_created ON chat_match_events (created_at DESC) WHERE router_error IS NOT NULL;

ALTER TABLE chat_match_events ENABLE ROW LEVEL SECURITY;

-- INSERT only: users log their own events via auth.client (user JWT).
-- No SELECT / UPDATE / DELETE policies — analytics reads go through supabaseAdmin.
-- Mirrors the chat_messages INSERT policy pattern above.
DROP POLICY IF EXISTS "Users can create own match events" ON chat_match_events;
CREATE POLICY "Users can create own match events"
  ON chat_match_events FOR INSERT
  WITH CHECK (user_id = auth.uid());

GRANT INSERT ON chat_match_events TO authenticated;

-- ===== chat_messages.is_fallback (2026-05-15) =====
-- When the main LLM call fails (API error/timeout) or returns empty content,
-- the chatbot substitutes a friendly fallback message instead of returning a
-- 500. Those substituted rows are flagged here so audits can distinguish them
-- from real bot replies. Set by both api.chat.ts (web) and
-- discord-bot.server.ts (Discord) via the shared reportChatFallback() helper
-- in app/lib/chat.server.ts.

ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS is_fallback BOOLEAN NOT NULL DEFAULT FALSE;

-- Partial index — sparse-true assumption; only the (rare) fallback rows are
-- indexed for fast audit queries. If fallback rate ever exceeds ~5% sustained,
-- Anthropic is broken and we have bigger problems.
CREATE INDEX IF NOT EXISTS idx_chat_messages_fallback
  ON chat_messages (created_at DESC)
  WHERE is_fallback = TRUE;

-- ===== chat_match_events.classification + router_skipped (2026-05-15) =====
-- Pre-router classifier columns. A dedicated Haiku classifier decides whether
-- the v2 router needs to fire for this turn. See app/lib/chat-classifier.server.ts
-- and claude_business docs/chat-architecture.md § Pre-router classifier.
--
-- classification: 'ROUTE' | 'GREETING' | 'PRODUCT' | 'ACCOUNT' | 'ERROR' | NULL
--   NULL on rows from before the classifier shipped.
-- router_skipped: TRUE iff there is no router result. Default FALSE so
--   pre-flag rows correctly report "router fired".

ALTER TABLE chat_match_events
  ADD COLUMN IF NOT EXISTS classification TEXT;

ALTER TABLE chat_match_events
  ADD COLUMN IF NOT EXISTS router_skipped BOOLEAN NOT NULL DEFAULT FALSE;

-- Partial index — sparse-true assumption mirrors the fallback index.
-- Powers "show me all turns where the router was skipped" audit queries.
CREATE INDEX IF NOT EXISTS idx_match_events_router_skipped
  ON chat_match_events (created_at DESC)
  WHERE router_skipped = TRUE;

-- Index on classification for category-rate dashboards ("what % were GREETING
-- this week?"). Every row is non-null now that the classifier always runs, so
-- a WHERE-clause predicate would prune nothing — keep it as a plain index.
CREATE INDEX IF NOT EXISTS idx_match_events_classification
  ON chat_match_events (classification, created_at DESC);

-- router_version was NOT NULL in the original CREATE TABLE — fine when the
-- router always fired. With the pre-router classifier, SKIP turns don't fire
-- the router and we write router_version=NULL. Drop the constraint so those
-- inserts land. Idempotent in Postgres (no-op if already nullable).
ALTER TABLE chat_match_events
  ALTER COLUMN router_version DROP NOT NULL;

-- ===== chat_match_events stands alone (US-15 AC7, 2026-09-10) =====
-- The main widget stores no message content: no chat_conversations row, no
-- chat_messages row. Its telemetry row can therefore reference neither, so
-- both foreign keys go (they were ON DELETE CASCADE — the one-off delete
-- below would otherwise take the router rows with it). user_id → profiles
-- stays. Fallback flag + category move here so the dashboard and the
-- chat-health loop count every surface. Run IN THIS ORDER; never DROP TABLE.
--
-- 0. Backfill the surface name so `router_context->>'platform'` replaces the
--    `chat_conversations!inner(platform)` embed everywhere (only Discord and
--    YouTube wrote it before).
UPDATE chat_match_events
  SET router_context = coalesce(router_context, '{}'::jsonb) || '{"platform":"shopify"}'::jsonb
  WHERE router_context->>'platform' IS NULL;

-- 1. Constraints (confirm names first:
--    SELECT conname FROM pg_constraint WHERE conrelid = 'chat_match_events'::regclass;)
ALTER TABLE chat_match_events DROP CONSTRAINT IF EXISTS chat_match_events_message_id_fkey;
ALTER TABLE chat_match_events DROP CONSTRAINT IF EXISTS chat_match_events_conversation_id_fkey;

-- 2. Columns. ADD COLUMN IF NOT EXISTS, never CREATE TABLE IF NOT EXISTS.
ALTER TABLE chat_match_events ADD COLUMN IF NOT EXISTS is_fallback BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE chat_match_events ADD COLUMN IF NOT EXISTS failure_mode TEXT;

-- 3. PostgREST caches relationships and columns.
NOTIFY pgrst, 'reload schema';

-- 4. One-off: the widget's existing transcripts. Widget turns are guest-owned
--    (api.chat.ts forceGuest) since the 2026-06-12 v2 cutover; before it the
--    v1 widget wrote under the customer's profile. Profile-owned shopify rows
--    after the cutover are the blog chat bubble's and stay. Count (expect
--    266 = 211 guest + 55 pre-cutover), then delete; chat_messages cascade.
--    SELECT count(*) FROM chat_conversations c
--      WHERE c.platform = 'shopify'
--        AND (EXISTS (SELECT 1 FROM guest_chat_sessions g WHERE g.id = c.user_id) OR c.created_at < '2026-06-12');
--    DELETE FROM chat_conversations c
--      WHERE c.platform = 'shopify'
--        AND (EXISTS (SELECT 1 FROM guest_chat_sessions g WHERE g.id = c.user_id) OR c.created_at < '2026-06-12');

-- ===== youtube_bot_log (YouTube comment auto-poster, 2026-05-20) =====
-- One table holds both: (a) posted replies — full audit data, kept forever;
-- (b) skipped comments — the comment_id for dedup (a finished follow-up also
--     its classification, US-15 AC68), deleted 8 days after the
--     claim (app/lib/youtube-bot-store.server.ts cleanupSkippedRows, US-15 AC68).
--     A skipped row with a reply_text is an answer Google refused for the whole
--     account, kept for a later tick to post (US-27 AC6; states: youtube-bot-claim.ts).
--
-- Race-safe via UNIQUE on youtube_comment_id: the bot INSERTs a claim row
-- (posted=FALSE) before running the LLM pipeline; if another Fly machine
-- already claimed the same comment, the insert silently fails (ON CONFLICT
-- DO NOTHING) and the second machine skips. After pipeline:
--   - POSTED → UPDATE the row with posted=TRUE + full audit data
--   - SKIPPED / FILTERED → row stays as posted=FALSE
-- See app/lib/youtube-bot.server.ts.

CREATE TABLE IF NOT EXISTS youtube_bot_log (
  id                  BIGSERIAL PRIMARY KEY,
  youtube_comment_id  TEXT NOT NULL UNIQUE,
  posted              BOOLEAN NOT NULL,
  user_channel        TEXT,
  user_comment        TEXT,
  video_id            TEXT,
  reply_text          TEXT,
  posted_youtube_id   TEXT,
  classification      TEXT,
  router_handles      TEXT[],
  posted_at           TIMESTAMPTZ,
  processed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_yt_bot_log_dedup  ON youtube_bot_log (youtube_comment_id);
CREATE INDEX IF NOT EXISTS idx_yt_bot_log_posted ON youtube_bot_log (posted_at DESC) WHERE posted = TRUE;

ALTER TABLE youtube_bot_log ENABLE ROW LEVEL SECURITY;
-- (No policies; service role bypasses RLS. No user-facing reads.)

-- Cleanup function: keep all posted rows forever; keep only last 200 unposted
-- rows. No longer called since US-15 AC68 (2026-11-17): the tick deletes
-- unposted rows by age instead. Left in place until it is dropped live.
CREATE OR REPLACE FUNCTION youtube_bot_cleanup_skipped()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
-- The body names youtube_bot_log unqualified, so '' would break it.
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM youtube_bot_log
  WHERE posted = FALSE
    AND id NOT IN (
      SELECT id FROM youtube_bot_log
      WHERE posted = FALSE
      ORDER BY id DESC
      LIMIT 200
    );
END;
$$;

-- ===== Force PostgREST to reload schema cache =====
-- After table changes, PostgREST may hold stale OIDs. This nudges it to refresh.
-- NOTE: This is not always reliable — if saves break after schema changes,
-- restart the Supabase project (Settings > General > Restart project).
NOTIFY pgrst, 'reload schema';

-- ===== v2 email reminders (local-first decision record §10) =====
-- The ONLY health-adjacent data the v2 server stores: a provider-verified
-- email + due-item labels/dates + the capability token. No user_id (v2 has no
-- accounts), no values, no results, no reasoning. The token is stored RAW
-- because the daily cron must embed it in the unsubscribe link it emails; §10
-- accepts the leak risk (the token can only touch the reminder schedule).
CREATE TABLE IF NOT EXISTS reminder_optin_v2 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,  -- normalised to lowercase in code; one subscription per address
  -- 'typed' (US-23): address typed at the PDF capture, delivery-validated via
  -- the Resend bounce webhook rather than provider-verified. Live constraint
  -- ALTERed 2026-08-14 (CREATE TABLE IF NOT EXISTS is a no-op on live tables).
  provider TEXT NOT NULL CHECK (provider IN ('google-drive', 'dropbox', 'github', 'typed')),
  token TEXT NOT NULL UNIQUE,
  schedule JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{category, label, dueAt}]
  last_sent JSONB NOT NULL DEFAULT '{}'::jsonb,  -- {category: 'YYYY-MM-DD'} re-send cooldowns
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2026-11-11 (reminders, Brad's yes): the day a reminder pass stamped before
-- sending to this row. A later re-run the same day (after a restart) reads it and
-- skips the send. Not a mutex: the cron lock decides who runs. NULL = never stamped.
ALTER TABLE reminder_optin_v2 ADD COLUMN IF NOT EXISTS attempting_on DATE;
-- Applied to production 2026-11-11 with the cron_lock columns above; nullable, no default, RLS on.

-- Both lanes INSERT, and a 23505 on this UNIQUE means a row already exists.
-- Address-only opt-ins then refresh the schedule at most, never a new token.
-- The Google-verified lane then rotates the token with one compare-and-set
-- (only a row not yet verified matches) and reads the token back (US-17 AC16).

-- Service-role only (no policies = zero rows via the anon/authenticated API).
ALTER TABLE reminder_optin_v2 ENABLE ROW LEVEL SECURITY;

INSERT INTO cron_lock (lock_name, locked_by, locked_at, lock_date)
VALUES ('reminder_v2_cron', NULL, NULL, '1970-01-01')
ON CONFLICT DO NOTHING;

-- ===== product telemetry (usage-audit 2026-08, Part 3) =====
-- Two operational tables, NO health data. Service-role only (RLS enabled, no
-- policies = zero rows via anon/authenticated API), matching reminder_optin_v2.

-- Feedback submissions — mirrors the feedback email (api.feedback.ts) so
-- feedback becomes queryable by the weekly product-health loop. The email to
-- Brad remains the primary delivery; this insert is fire-and-forget.
CREATE TABLE IF NOT EXISTS feedback_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  customer_id TEXT,          -- Shopify logged_in_customer_id, NULL for guests
  source TEXT NOT NULL DEFAULT 'widget',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE feedback_submissions ENABLE ROW LEVEL SECURITY;

-- Anonymous funnel events — event name (enum PRODUCT_EVENT_NAMES in
-- packages/health-core/src/product-events.ts) + visitor UUID (hr_vid) +
-- optional small allow-listed metadata. NEVER health values or free text;
-- shape enforced in app/lib/product-events.server.ts.
CREATE TABLE IF NOT EXISTS product_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_product_events_name_time ON product_events(event_name, created_at);
CREATE INDEX IF NOT EXISTS idx_product_events_visitor ON product_events(visitor_id);
ALTER TABLE product_events ENABLE ROW LEVEL SECURITY;

-- ===== Question text is kept for 30 days; addresses are hashed (US-15 AC7, 2026-09-10) =====
-- Three privacy changes to the chat audit, applied together. Run IN THIS ORDER;
-- never DROP TABLE. Every statement is idempotent.
--
-- 1. The daily purge (app/lib/chat-purge-cron.server.ts) nulls `message` on
--    rows older than 30 days, so the column can no longer be NOT NULL.
--    (No-op in Postgres if it is already nullable.)
ALTER TABLE chat_match_events ALTER COLUMN message DROP NOT NULL;

-- 2. The purge's lock row. One machine per day, shared by both Fly apps —
--    they share this Supabase project, and the table is shared too, so a
--    single lock is correct (unlike trending, which writes per-store).
--    Sentinel past date, not NULL: see the note above the reminder_cron seed.
INSERT INTO cron_lock (lock_name, locked_by, locked_at, lock_date)
VALUES ('chat_text_purge', NULL, NULL, '1970-01-01')
ON CONFLICT DO NOTHING;

-- 3. guest_chat_sessions.ip_address now holds a salted HMAC of the address
--    (hashClientIp in app/lib/supabase.server.ts), never the address. The
--    column and its index are unchanged — every reader compares for equality.
--    One-off for the rows written before this: overwrite the raw values. They
--    are NOT re-hashed — the hash is derived from a server secret that has no
--    business in a SQL console, and an old row's only use is matching a
--    returning guest's session token, which simply mints a new session
--    instead. NOT NULL, so overwrite rather than NULL (same move as
--    data-purge-2026-06.sql).
UPDATE guest_chat_sessions
SET ip_address = 'purged-2026-09-10'
-- Only an IP literal qualifies: a hashed value (base64url) or an earlier
-- 'purged-' marker never matches, so this is safe to run before or after the
-- deploy that starts hashing.
WHERE ip_address ~ '^[0-9a-fA-F:.]+$';

-- Verify: expect 0 rows still holding anything that parses as an address.
-- SELECT COUNT(*) FROM guest_chat_sessions WHERE ip_address ~ '^[0-9a-fA-F:.]+$';

-- 4. PostgREST caches column nullability.
NOTIFY pgrst, 'reload schema';

-- ===== Bubble/embed transcripts join the 30-day purge (US-15 AC8, 2026-09-10) =====
ALTER TABLE chat_messages ALTER COLUMN content DROP NOT NULL;
NOTIFY pgrst, 'reload schema';

-- ===== chat_match_events.router_output_tokens (US-15 AC37, 2026-10-14) =====
-- Apply to production BEFORE deploying the code that writes it: every surface
-- inserts this column, so without it every match-event insert fails.
-- The router's output token count, so router latency can be judged against
-- reply length (Sentry 6Z). A reply that arrived but did not parse keeps its
-- real count; 0 when no reply arrived (timeout, API error), like
-- router_input_tokens; NULL when the router did not run.
ALTER TABLE chat_match_events ADD COLUMN IF NOT EXISTS router_output_tokens integer;
NOTIFY pgrst, 'reload schema';

-- ===== iPhone app: App Attest keys (US-52, ios/architecture.md D8, 2026-10-21) =====
-- Chat and lab upload for the iPhone app. Operational data only: a public key,
-- a counter, an environment, and today's use counts. No IP, device name, health
-- value or request content. Apply before the first deploy that serves
-- /api/app/v1/* (until then, and until APP_ATTEST_TEAM_ID is set, they answer 503).
CREATE TABLE IF NOT EXISTS app_attest_keys (
  key_id text PRIMARY KEY,
  public_key text NOT NULL,
  sign_count bigint NOT NULL DEFAULT 0,
  environment text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_attest_keys ADD COLUMN IF NOT EXISTS use_day date;
ALTER TABLE app_attest_keys ADD COLUMN IF NOT EXISTS chat_uses integer NOT NULL DEFAULT 0;
ALTER TABLE app_attest_keys ADD COLUMN IF NOT EXISTS lab_uses integer NOT NULL DEFAULT 0;

-- Service role only: RLS on, no policies.
ALTER TABLE app_attest_keys ENABLE ROW LEVEL SECURITY;

-- One row-locked step per request: advance the counter if higher, and count
-- one use of `p_kind` against the key's daily cap. Returns 'ok', 'stale'
-- (counter not higher: a replay or out of order), 'limit' (the counter still
-- advances: the assertion is spent) or 'unknown'.
CREATE OR REPLACE FUNCTION app_attest_use(p_key_id text, p_count bigint, p_kind text, p_cap integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r app_attest_keys%ROWTYPE;
  today date := (now() AT TIME ZONE 'utc')::date;
  chat integer;
  lab integer;
BEGIN
  IF p_kind NOT IN ('chat', 'lab') THEN
    RAISE EXCEPTION 'unknown kind';
  END IF;
  SELECT * INTO r FROM app_attest_keys WHERE key_id = p_key_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'unknown';
  END IF;
  IF p_count <= r.sign_count THEN
    RETURN 'stale';
  END IF;
  chat := CASE WHEN r.use_day = today THEN r.chat_uses ELSE 0 END;
  lab := CASE WHEN r.use_day = today THEN r.lab_uses ELSE 0 END;
  IF (p_kind = 'chat' AND chat + 1 > p_cap) OR (p_kind = 'lab' AND lab + 1 > p_cap) THEN
    UPDATE app_attest_keys SET sign_count = p_count, use_day = today, chat_uses = chat, lab_uses = lab
      WHERE key_id = p_key_id;
    RETURN 'limit';
  END IF;
  UPDATE app_attest_keys SET
    sign_count = p_count,
    use_day = today,
    chat_uses = chat + CASE WHEN p_kind = 'chat' THEN 1 ELSE 0 END,
    lab_uses = lab + CASE WHEN p_kind = 'lab' THEN 1 ELSE 0 END
    WHERE key_id = p_key_id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION app_attest_use(text, bigint, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_attest_use(text, bigint, text, integer) TO service_role;
NOTIFY pgrst, 'reload schema';

-- ===== chat_question_archive: scrubbed web chat questions (US-15 AC44, 2026-10-30) =====
-- Apply to production BEFORE deploying the code that writes it. Until then the
-- purge's archive insert fails, is counted as skipped, and the purge itself
-- still runs. One scrubbed question per row, kept with no end date to improve
-- the chatbot: the question with identifying details replaced, its platform,
-- and the Monday (UTC) of the week it was asked. No row, conversation, user or
-- session id, and no created_at: ids are random and a run inserts its copies
-- in one shuffled batch. Service role only: RLS on, no policies.
CREATE TABLE IF NOT EXISTS chat_question_archive (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('shopify', 'widget')),
  week     date NOT NULL,
  question text NOT NULL
);
ALTER TABLE chat_question_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON chat_question_archive FROM anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== single_use_claims =====
-- The connector stores a SHA-256 hex key and claim kind. Successful claims
-- sweep older rows of the same kind. Keep mcp-code and mcp-confirm for one
-- hour each and mcp-import for 62 minutes. Service role only, RLS on, no
-- policies. Columns only ever via ADD COLUMN IF NOT EXISTS, never DROP.
CREATE TABLE IF NOT EXISTS single_use_claims (key text primary key, kind text not null, created_at timestamptz not null default now());
ALTER TABLE single_use_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON single_use_claims FROM anon, authenticated;

-- The refresh decision and the cleanup index (US-32 AC72). The mcp-refresh and
-- mcp-refresh-ended kinds are kept for 91 days. Check after a run:
--   select proname from pg_proc where proname = 'mcp_rotate_refresh';   -- one row
CREATE INDEX IF NOT EXISTS idx_single_use_claims_kind_time ON public.single_use_claims (kind, created_at);

-- An earlier four-argument draft, if a scratch database still has it.
DROP FUNCTION IF EXISTS public.mcp_rotate_refresh(text, text, text, bigint);
CREATE OR REPLACE FUNCTION public.mcp_rotate_refresh(p_ended text, p_current text, p_next text, p_exp bigint, p_end boolean)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE checked_at timestamptz; first_use timestamptz;
BEGIN
  IF p_ended IS NULL OR p_current IS NULL OR p_next IS NULL OR p_end IS NULL THEN RETURN 'invalid'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_ended, 0));
  checked_at := clock_timestamp();
  IF p_exp IS NULL OR checked_at >= to_timestamp(p_exp) THEN RETURN 'expired'; END IF;
  IF EXISTS (SELECT 1 FROM public.single_use_claims WHERE key = p_ended) THEN RETURN 'ended'; END IF;

  INSERT INTO public.single_use_claims (key, kind, created_at)
    VALUES (p_current, 'mcp-refresh', checked_at) ON CONFLICT DO NOTHING;
  SELECT created_at INTO first_use FROM public.single_use_claims WHERE key = p_next;
  IF first_use IS NULL OR checked_at <= first_use + interval '30 seconds' THEN RETURN 'allow'; END IF;

  IF NOT p_end THEN RETURN 'late'; END IF;
  INSERT INTO public.single_use_claims (key, kind, created_at)
    VALUES (p_ended, 'mcp-refresh-ended', checked_at) ON CONFLICT DO NOTHING;
  RETURN 'replay';
END; $$;
REVOKE EXECUTE ON FUNCTION public.mcp_rotate_refresh(text, text, text, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_rotate_refresh(text, text, text, bigint, boolean) TO service_role;
NOTIFY pgrst, 'reload schema';

-- ===== Android signing keys (US-84) =====
CREATE TABLE IF NOT EXISTS android_attest_keys (
  key_id text PRIMARY KEY,
  public_key text NOT NULL,
  sign_count bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE android_attest_keys ADD COLUMN IF NOT EXISTS use_day date;
ALTER TABLE android_attest_keys ADD COLUMN IF NOT EXISTS chat_uses integer NOT NULL DEFAULT 0;
ALTER TABLE android_attest_keys ADD COLUMN IF NOT EXISTS lab_uses integer NOT NULL DEFAULT 0;
ALTER TABLE android_attest_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON android_attest_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON android_attest_keys TO service_role;

DROP FUNCTION IF EXISTS android_attest_use(text, bigint, integer);
CREATE OR REPLACE FUNCTION android_attest_use(p_key_id text, p_count bigint, p_cap integer, p_kind text DEFAULT 'chat')
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r android_attest_keys%ROWTYPE;
  today date;
  used integer;
BEGIN
  SELECT * INTO r FROM android_attest_keys WHERE key_id = p_key_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  IF p_count IS NULL OR p_count <= r.sign_count OR p_count > 9007199254740991 THEN
    RETURN 'stale';
  END IF;
  today := (clock_timestamp() AT TIME ZONE 'utc')::date;
  IF p_kind IS NULL OR p_kind NOT IN ('chat', 'lab') THEN RETURN 'unknown'; END IF;
  IF r.use_day IS DISTINCT FROM today THEN
    r.chat_uses := 0;
    r.lab_uses := 0;
  END IF;
  used := CASE WHEN p_kind = 'chat' THEN r.chat_uses ELSE r.lab_uses END;
  UPDATE android_attest_keys SET sign_count = p_count, use_day = today,
    chat_uses = r.chat_uses + CASE WHEN p_kind = 'chat' AND used < p_cap THEN 1 ELSE 0 END,
    lab_uses = r.lab_uses + CASE WHEN p_kind = 'lab' AND used < p_cap THEN 1 ELSE 0 END
    WHERE key_id = p_key_id;
  RETURN CASE WHEN used < p_cap THEN 'ok' ELSE 'limit' END;
END;
$$;
REVOKE ALL ON FUNCTION android_attest_use(text, bigint, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION android_attest_use(text, bigint, integer, text) TO service_role;
NOTIFY pgrst, 'reload schema';

-- ===== Lock down SECURITY DEFINER functions (2026-10-21) =====
-- KEEP THIS SECTION LAST. A definer function runs with its owner's rights,
-- and Postgres grants EXECUTE to PUBLIC on every new function; Supabase's
-- default privileges add anon and authenticated. So anyone holding the anon
-- key could call these through PostgREST /rpc. A first run creates each one
-- with those open defaults, so these revokes must run after every CREATE above.
--
-- Callers (repo + claude_business, 2026-10-21): add_message_credits
-- (webhooks.orders-paid -> supabaseAdmin) and youtube_bot_cleanup_skipped
-- (youtube-bot.server cron -> supabaseAdmin), both with the service key.
-- No other function here has a caller. handle_new_user is the
-- on_auth_user_created trigger on auth.users; Postgres checks EXECUTE on a
-- trigger function only at CREATE TRIGGER, never when the trigger fires.
REVOKE EXECUTE ON FUNCTION public.add_message_credits(uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deduct_message_credit(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.youtube_bot_cleanup_skipped() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_message_credits(uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.youtube_bot_cleanup_skipped() TO service_role;
ALTER FUNCTION public.youtube_bot_cleanup_skipped() SET search_path = public, pg_temp;
--
-- Rollback (restores the pre-2026-10-21 ACLs of the functions above):
--   GRANT EXECUTE ON FUNCTION public.add_message_credits(uuid, integer, text) TO PUBLIC, anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.deduct_message_credit(uuid) TO PUBLIC, anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.handle_new_user() TO PUBLIC, anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.youtube_bot_cleanup_skipped() TO PUBLIC, anon, authenticated;
--   ALTER FUNCTION public.youtube_bot_cleanup_skipped() RESET search_path;
