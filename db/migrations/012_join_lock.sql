-- Joining locks the trip against other joins only. A full row lock also blocked a bill or guest being added, which holds
-- the trip lock that joining waits for next, so the two could stop each other. Safe to run again.
CREATE OR REPLACE FUNCTION join_trip(p_hash bytea, p_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp AS $$
DECLARE t uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO t FROM public.trips WHERE invite_hash = p_hash AND invite_expires > now() AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF t IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(t::text));   -- same lock the API takes before adding people
  IF NOT EXISTS (SELECT 1 FROM public.trip_members WHERE trip_id = t AND user_id = auth.uid())
     AND (SELECT count(*) FROM public.trip_members WHERE trip_id = t) >= 50 THEN
    RAISE EXCEPTION 'trip is full' USING ERRCODE = 'TM050';
  END IF;
  INSERT INTO public.trip_members (trip_id, user_id, display_name) VALUES (t, auth.uid(), p_name)
    ON CONFLICT (trip_id, user_id) DO NOTHING;
  IF FOUND THEN UPDATE public.trips SET invite_hash = NULL, invite_expires = NULL WHERE id = t; END IF;
  RETURN t;
END $$;
