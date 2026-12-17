-- Scratch database only. Pass if the block completes and both sessions match every expected result and wait.
-- Apply the migration twice first. As owner, freeze the decision clock in a temporary
-- copy so the exact boundary is repeatable. Keep the real clock for the lock checks.
BEGIN;
DO $$
DECLARE
  a text := repeat('a',64);
  b text := repeat('b',64);
  c text := repeat('c',64);
  expiry bigint := 4102444800;
BEGIN
  EXECUTE replace(replace(pg_get_functiondef(
    'public.mcp_rotate_refresh(text,text,text,bigint,boolean)'::regprocedure),
    'public.mcp_rotate_refresh(', 'pg_temp.rotate_fixed('), 'clock_timestamp()', 'transaction_timestamp()');
  INSERT INTO public.single_use_claims(key,kind,created_at)
    VALUES (c,'mcp-refresh',now()-interval '30 seconds');
  IF pg_temp.rotate_fixed(NULL,b,c,expiry,true) IS DISTINCT FROM 'invalid'
    OR pg_temp.rotate_fixed(a,NULL,c,expiry,true) IS DISTINCT FROM 'invalid'
    OR pg_temp.rotate_fixed(a,b,NULL,expiry,true) IS DISTINCT FROM 'invalid'
    OR pg_temp.rotate_fixed(a,b,c,NULL,true) IS DISTINCT FROM 'expired'
    THEN RAISE EXCEPTION 'NULL guard'; END IF;
  IF pg_temp.rotate_fixed(a,b,c,expiry,true) IS DISTINCT FROM 'allow'
    THEN RAISE EXCEPTION 'exactly 30 seconds'; END IF;
  UPDATE public.single_use_claims SET created_at = now()-interval '30.000001 seconds' WHERE key=c;
  IF pg_temp.rotate_fixed(a,b,c,expiry,false) IS DISTINCT FROM 'late'
    THEN RAISE EXCEPTION 'late with switch off'; END IF;
  IF pg_temp.rotate_fixed(a,b,c,expiry,true) IS DISTINCT FROM 'replay'
    THEN RAISE EXCEPTION 'just over 30 seconds'; END IF;
  IF pg_temp.rotate_fixed(a,b,c,expiry,false) IS DISTINCT FROM 'ended'
    THEN RAISE EXCEPTION 'already ended'; END IF;
END; $$;
ROLLBACK;

-- Use two psql sessions A and B
-- at READ COMMITTED. Run each labelled block separately, omitting the comment marks.
-- Use fresh keys on reruns. Repeat the setup in both sessions.
-- SET ROLE service_role;
-- PREPARE rotate(text,text,text) AS SELECT public.mcp_rotate_refresh(
--   repeat($1,64), repeat($2,64), repeat($3,64), 4102444800,true);
-- SELECT has_function_privilege(r, 'public.mcp_rotate_refresh(text,text,text,bigint,boolean)', 'EXECUTE')
-- FROM unnest(ARRAY['anon','authenticated','service_role']) r;  -- false, false, true
--
-- A
-- BEGIN;
-- EXECUTE rotate('a','1','2');  -- allow
-- SELECT created_at FROM public.single_use_claims WHERE key=repeat('1',64);
-- B
-- EXECUTE rotate('a','1','2');  -- waits until A commits, then allow
-- A
-- COMMIT;
-- B
-- SELECT created_at FROM public.single_use_claims WHERE key=repeat('1',64); -- original timestamp
-- EXECUTE rotate('a','2','3');  -- allow
-- EXECUTE rotate('a','1','2');  -- allow within 30 seconds
-- UPDATE public.single_use_claims SET created_at=clock_timestamp()-interval '31 seconds' WHERE key=repeat('2',64);
-- EXECUTE rotate('a','2','3');  -- allow without resetting grace
-- A
-- BEGIN;
-- EXECUTE rotate('a','1','2');  -- replay
-- B
-- EXECUTE rotate('a','3','4');  -- waits, then ended
-- A
-- COMMIT;
-- SELECT kind FROM public.single_use_claims WHERE key=repeat('a',64); -- mcp-refresh-ended
-- EXECUTE rotate('a','2','3');  -- ended
-- EXECUTE rotate('b','5','6');  -- allow
--
-- A
-- BEGIN;
-- EXECUTE rotate('b','5','6');
-- B
-- SELECT public.mcp_rotate_refresh(repeat('b',64),repeat('6',64),repeat('7',64),
--   floor(extract(epoch from clock_timestamp()))::bigint+5,true); -- waits, then expired
-- A, at least six seconds later
-- COMMIT;
-- SELECT count(*) FROM public.single_use_claims WHERE key=repeat('6',64); -- zero
--
-- A, cleanup cutoff used by the server
-- BEGIN;
-- INSERT INTO public.single_use_claims(key,kind,created_at)
-- SELECT repeat(k,64),kind,now()-interval '91 days'-age FROM (VALUES
-- ('c','mcp-refresh',interval '1 second'), ('d','mcp-refresh',interval '0 seconds'),
-- ('e','mcp-refresh-ended',interval '1 second'), ('f','mcp-refresh-ended',interval '0 seconds')
-- ) AS rows(k,kind,age);
-- DELETE FROM public.single_use_claims WHERE kind IN ('mcp-refresh','mcp-refresh-ended')
-- AND created_at < now()-interval '91 days' RETURNING left(key,1); -- c and e only
-- ROLLBACK;
