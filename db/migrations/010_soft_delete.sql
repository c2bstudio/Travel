-- Deleting a trip, a stop, a review or a saved place hides it; the clean-up removes it 30 days later.
-- Deleting an account still removes rows for good. Safe to run again.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['trips', 'trip_items', 'reviews', 'saved_places'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS deleted_at timestamptz', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (deleted_at) WHERE deleted_at IS NOT NULL', t || '_deleted_idx', t);
    -- restrictive: it applies on top of every other policy, so no signed-in query can read a deleted row
    EXECUTE format('DROP POLICY IF EXISTS live_only ON %I', t);
    EXECUTE format('CREATE POLICY live_only ON %I AS RESTRICTIVE FOR SELECT USING (deleted_at IS NULL)', t);
  END LOOP;
END $$;

-- A deleted trip has no members or owner as far as access goes: that also hides its bills and payments.
CREATE OR REPLACE FUNCTION is_trip_member(t uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.trip_members m JOIN public.trips x ON x.id = m.trip_id
                  WHERE m.trip_id = t AND m.user_id = auth.uid() AND x.deleted_at IS NULL);
$$;
CREATE OR REPLACE FUNCTION is_trip_owner(t uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.trips WHERE id = t AND owner_id = auth.uid() AND deleted_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION join_trip(p_hash bytea, p_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp AS $$
DECLARE t uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO t FROM public.trips WHERE invite_hash = p_hash AND invite_expires > now() AND deleted_at IS NULL FOR UPDATE;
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

CREATE OR REPLACE VIEW visible_reviews AS
  SELECT r.* FROM reviews r WHERE r.deleted_at IS NULL AND (SELECT count(*) FROM review_reports x WHERE x.review_id = r.id) < 3;
