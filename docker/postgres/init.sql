-- Create restricted non-superuser application role for RLS-enforced tenant queries.
-- Migrations run as the database owner (zunowave); tenant-scoped runtime queries
-- switch to zunowave_app inside transactions via SET LOCAL ROLE zunowave_app.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zunowave_app') THEN
    CREATE ROLE zunowave_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO zunowave_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO zunowave_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO zunowave_app;
