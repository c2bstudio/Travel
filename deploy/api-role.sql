-- The login the API connects with on a server, instead of the database superuser. Run after every migration,
-- so new tables are granted too. BYPASSRLS: sign-in and sessions are read before anyone is known; user data
-- is still read after SET ROLE trailmate_app, where row-level security applies.
\getenv pw API_DB_PASSWORD
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trailmate_api') THEN
    CREATE ROLE trailmate_api;
  END IF;
END $$;
ALTER ROLE trailmate_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD :'pw';
GRANT trailmate_app TO trailmate_api;
GRANT USAGE ON SCHEMA public, auth TO trailmate_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO trailmate_api;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO trailmate_api;
