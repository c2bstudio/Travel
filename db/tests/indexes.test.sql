\set ON_ERROR_STOP on
-- Standing schema checks. Any FAIL line fails npm run test:db.
DO $$ DECLARE r record; n int := 0; BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tbl, c.conname FROM pg_constraint c
           WHERE c.contype = 'f' AND NOT EXISTS (
             SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid
               AND (i.indkey::text || ' ') LIKE (array_to_string(c.conkey, ' ') || ' %'))
  LOOP RAISE NOTICE 'FAIL foreign key without a supporting index: % %', r.tbl, r.conname; n := n + 1; END LOOP;
  IF n = 0 THEN RAISE NOTICE 'PASS every foreign key has a supporting index'; END IF;
END $$;

DO $$ DECLARE r record; n int := 0; BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r'
             AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')
  LOOP RAISE NOTICE 'FAIL table without a primary key: %', r.relname; n := n + 1; END LOOP;
  IF n = 0 THEN RAISE NOTICE 'PASS every table has a primary key'; END IF;
END $$;

DO $$ DECLARE r record; n int := 0; BEGIN
  FOR r IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
             AND relname NOT IN ('places', 'spatial_ref_sys')  -- shared reference data (spatial_ref_sys is PostGIS's own table)
             AND NOT relrowsecurity
  LOOP RAISE NOTICE 'FAIL row level security is off for %', r.relname; n := n + 1; END LOOP;
  IF n = 0 THEN RAISE NOTICE 'PASS row level security is on for every user-data table'; END IF;
END $$;

DO $$ DECLARE r record; n int := 0; BEGIN
  FOR r IN SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef
             AND (proconfig IS NULL OR proconfig::text NOT LIKE '%search_path%')
  LOOP RAISE NOTICE 'FAIL SECURITY DEFINER function without a pinned search_path: %', r.proname; n := n + 1; END LOOP;
  IF n = 0 THEN RAISE NOTICE 'PASS every SECURITY DEFINER function pins search_path'; END IF;
END $$;
