-- US-32 AC72 adds a refresh decision and an index for claim cleanup.
-- Run after single_use_claims exists and before enabling issuance.
-- Safe to run twice. Both refresh kinds are kept for 91 days.
-- Check for one row after applying the file.
-- select proname from pg_proc where proname = 'mcp_rotate_refresh';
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
