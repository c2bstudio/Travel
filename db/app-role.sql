-- The role the API switches to for user data. Row-level security applies to it.
-- Run once per database, after schema.sql, as the owner.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trailmate_app') THEN
    CREATE ROLE trailmate_app NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public, auth TO trailmate_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON trips, trip_members, trip_items TO trailmate_app;
GRANT SELECT, INSERT, UPDATE ON expenses TO trailmate_app;
GRANT SELECT, INSERT ON expense_splits, settlements TO trailmate_app;
GRANT SELECT ON member_balances, places, users TO trailmate_app;
REVOKE EXECUTE ON FUNCTION join_trip(bytea, text), set_my_upi(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION join_trip(bytea, text), set_my_upi(uuid, text) TO trailmate_app;
