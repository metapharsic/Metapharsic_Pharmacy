-- =============================================================================
-- Metapharsic — Tenant isolation (Phase 1, IMPLEMENTATION_BASELINE §15 D11/D12)
-- PostgreSQL row-level security for every table with "organizationId" (STEP B)
-- and every branch-owned table (STEP C).
--
-- HOW TO APPLY (in this order, after a database backup):
--   1. psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/rls/tenant-rls.sql   (STEP A runs; safe before push)
--   2. npx prisma db push && npx prisma generate
--   3. npm run db:seed            (seeds countries/apps, backfills legal entities)
--   4. psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/rls/tenant-rls.sql   (now STEP B also applies)
-- Re-running is safe (idempotent).
--
-- Enforcement model:
--   * The shared Prisma client (src/lib/db/prisma.ts) sets app.current_org for every
--     query of a signed-in tenant user (bound in getSession, src/lib/db/tenant-scope.ts),
--     for that transaction only. setTenantDbContext(tx, orgId) does the same by hand.
--   * When app.current_org is set, rows of other organizations are invisible and
--     cannot be inserted/updated.
--   * When it is NOT set (platform jobs, seeds, routes not yet migrated) access is
--     unchanged, so the live app keeps working while routes adopt the context.
--   * Superuser / BYPASSRLS roles ignore RLS. Production must connect with a normal
--     role for the policies to bite.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- STEP A — backfill legacy NULL tenant keys (required before "prisma db push"
-- makes organizationId NOT NULL on these tables). Rows go to the default org.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  default_org text;
  t text;
BEGIN
  SELECT id INTO default_org FROM organizations
   WHERE id = 'default-org' OR code = 'DEFAULT'
   ORDER BY (id = 'default-org') DESC LIMIT 1;
  IF default_org IS NULL THEN
    SELECT id INTO default_org FROM organizations ORDER BY "createdAt" LIMIT 1;
  END IF;
  IF default_org IS NULL THEN
    RAISE NOTICE 'No organizations yet; nothing to backfill';
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['categories','products','customers','suppliers','doctors'] LOOP
    IF to_regclass(t) IS NOT NULL THEN
      EXECUTE format('UPDATE %I SET "organizationId" = $1 WHERE "organizationId" IS NULL', t)
        USING default_org;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- STEP B — row-level security policies
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_org() RETURNS text
  LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_org', true), '') $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'branches', 'organization_settings', 'categories', 'products', 'customers',
    'suppliers', 'doctors', 'cash_drawer_events', 'store_camera_mappings',
    'tenant_applications', 'legal_entities', 'regions', 'territories', 'zones',
    'transaction_tax_lines', 'einvoice_configs', 'einvoice_documents'
  ] LOOP
    IF to_regclass(t) IS NULL THEN
      RAISE NOTICE 'Skipping %, table not found (run prisma db push first)', t;
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (app_current_org() IS NULL OR "organizationId" = app_current_org())
         WITH CHECK (app_current_org() IS NULL OR "organizationId" = app_current_org())',
      t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- STEP C — branch-owned tables: a row is visible only when its branch belongs
-- to the current organization. Rows with no branch (shared) stay visible.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  c text;
BEGIN
  FOR t, c IN SELECT * FROM (VALUES
    ('racks', 'branchId'), ('inventory', 'branchId'), ('stock_adjustments', 'branchId'),
    ('batches', 'branchId'), ('sales', 'branchId'), ('held_bills', 'branchId'),
    ('prescriptions', 'branchId'), ('purchases', 'branchId'), ('gst_transactions', 'branchId'),
    ('narcotic_register', 'branchId'), ('storage_locations', 'branchId'),
    ('inventory_audits', 'branchId'), ('vouchers', 'branch_id'),
    ('purchase_requisitions', 'branch_id')
  ) AS v(tbl, col) LOOP
    IF to_regclass(t) IS NULL THEN
      RAISE NOTICE 'Skipping %, table not found (run prisma db push first)', t;
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %1$I
         USING (app_current_org() IS NULL OR %2$I IS NULL
                OR %2$I IN (SELECT id FROM branches WHERE "organizationId" = app_current_org()))
         WITH CHECK (app_current_org() IS NULL OR %2$I IS NULL
                OR %2$I IN (SELECT id FROM branches WHERE "organizationId" = app_current_org()))',
      t, c);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- STEP D: service switches. A shop reads its own rows and the country defaults
-- (no organization), and can never write: only SuperAdmin turns services on or off.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('service_settings') IS NULL THEN
    RAISE NOTICE 'Skipping service_settings, table not found (run prisma db push first)';
    RETURN;
  END IF;
  ALTER TABLE service_settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE service_settings FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON service_settings;
  DROP POLICY IF EXISTS tenant_read ON service_settings;
  DROP POLICY IF EXISTS platform_write ON service_settings;
  CREATE POLICY tenant_read ON service_settings FOR SELECT
    USING (app_current_org() IS NULL OR "organizationId" IS NULL OR "organizationId" = app_current_org());
  CREATE POLICY platform_write ON service_settings FOR ALL
    USING (app_current_org() IS NULL)
    WITH CHECK (app_current_org() IS NULL);
END $$;
