-- Phase 10A/10B/10C: SaaS Billing, Subscriptions, Entitlements & Immutable Credit Ledger

CREATE TABLE IF NOT EXISTS "subscription_plans" (
  "id" UUID NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT NOT NULL,
  "tier_rank" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_plans_code_key" ON "subscription_plans"("code");

CREATE TABLE IF NOT EXISTS "plan_versions" (
  "id" UUID NOT NULL,
  "plan_id" UUID NOT NULL REFERENCES "subscription_plans"("id") ON DELETE CASCADE,
  "version_number" INTEGER NOT NULL DEFAULT 1,
  "billing_interval" VARCHAR(24) NOT NULL,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'USD',
  "amount_minor" INTEGER NOT NULL DEFAULT 0,
  "included_credits" BIGINT NOT NULL DEFAULT 0,
  "trial_days" INTEGER NOT NULL DEFAULT 0,
  "is_current" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "plan_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "plan_versions_plan_ver_int_key"
  ON "plan_versions"("plan_id", "version_number", "billing_interval");

CREATE TABLE IF NOT EXISTS "feature_entitlements" (
  "id" UUID NOT NULL,
  "plan_version_id" UUID NOT NULL REFERENCES "plan_versions"("id") ON DELETE CASCADE,
  "feature_key" VARCHAR(64) NOT NULL,
  "int_limit" INTEGER,
  "bool_enabled" BOOLEAN,
  "string_value" VARCHAR(64),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feature_entitlements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "feature_entitlements_pv_key"
  ON "feature_entitlements"("plan_version_id", "feature_key");

CREATE TABLE IF NOT EXISTS "usage_price_versions" (
  "id" UUID NOT NULL,
  "resource_type" VARCHAR(64) NOT NULL,
  "unit" VARCHAR(32) NOT NULL,
  "credits_per_unit" INTEGER NOT NULL,
  "est_micro_usd_per_unit" BIGINT NOT NULL DEFAULT 0,
  "version_number" INTEGER NOT NULL DEFAULT 1,
  "is_current" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usage_price_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "usage_price_versions_res_ver_key"
  ON "usage_price_versions"("resource_type", "version_number");

CREATE TABLE IF NOT EXISTS "billing_customers" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "provider" VARCHAR(32) NOT NULL DEFAULT 'SANDBOX',
  "external_customer_id" VARCHAR(160),
  "billing_email" VARCHAR(160),
  "country_code" VARCHAR(8) NOT NULL DEFAULT 'IN',
  "tax_id" VARCHAR(64),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_customers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "billing_customers_workspace_id_key" ON "billing_customers"("workspace_id");

CREATE TABLE IF NOT EXISTS "subscriptions" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "plan_version_id" UUID NOT NULL REFERENCES "plan_versions"("id"),
  "pending_plan_version_id" UUID REFERENCES "plan_versions"("id"),
  "provider" VARCHAR(32) NOT NULL DEFAULT 'SANDBOX',
  "external_sub_id" VARCHAR(160),
  "status" VARCHAR(24) NOT NULL DEFAULT 'TRIALING',
  "is_simulated" BOOLEAN NOT NULL DEFAULT true,
  "current_period_start" TIMESTAMP(3) NOT NULL,
  "current_period_end" TIMESTAMP(3) NOT NULL,
  "trial_ends_at" TIMESTAMP(3),
  "grace_ends_at" TIMESTAMP(3),
  "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
  "cancelled_at" TIMESTAMP(3),
  "paused_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "subscriptions_ws_status_idx" ON "subscriptions"("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "credit_wallets" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "available_credits" BIGINT NOT NULL DEFAULT 0,
  "reserved_credits" BIGINT NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_wallets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_wallets_workspace_id_key" ON "credit_wallets"("workspace_id");

CREATE TABLE IF NOT EXISTS "credit_grants" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "source_type" VARCHAR(32) NOT NULL,
  "initial_credits" BIGINT NOT NULL,
  "remaining_credits" BIGINT NOT NULL,
  "expires_at" TIMESTAMP(3),
  "reference_id" VARCHAR(160),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_grants_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "credit_grants_ws_exp_idx" ON "credit_grants"("workspace_id", "expires_at");

CREATE TABLE IF NOT EXISTS "credit_ledger_entries" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "entry_type" VARCHAR(24) NOT NULL,
  "amount_credits" BIGINT NOT NULL,
  "balance_after" BIGINT NOT NULL,
  "grant_id" UUID,
  "reservation_id" UUID,
  "usage_event_id" UUID,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "description" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_ledger_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_ledger_entries_idem_key" ON "credit_ledger_entries"("idempotency_key");
CREATE INDEX IF NOT EXISTS "credit_ledger_entries_ws_created_idx" ON "credit_ledger_entries"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "credit_reservations" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "resource_type" VARCHAR(64) NOT NULL,
  "reserved_credits" BIGINT NOT NULL,
  "settled_credits" BIGINT,
  "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  "idempotency_key" VARCHAR(160) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "settled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_reservations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_reservations_idem_key" ON "credit_reservations"("idempotency_key");
CREATE INDEX IF NOT EXISTS "credit_reservations_ws_status_idx" ON "credit_reservations"("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "usage_events" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "user_id" UUID,
  "resource_type" VARCHAR(64) NOT NULL,
  "quantity" BIGINT NOT NULL,
  "unit" VARCHAR(32) NOT NULL,
  "credits_charged" BIGINT NOT NULL,
  "price_version_id" UUID,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "usage_events_idem_key" ON "usage_events"("idempotency_key");
CREATE INDEX IF NOT EXISTS "usage_events_ws_res_idx" ON "usage_events"("workspace_id", "resource_type", "created_at");

CREATE TABLE IF NOT EXISTS "provider_cost_records" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "usage_event_id" UUID,
  "provider" VARCHAR(48) NOT NULL,
  "estimated_micro_usd" BIGINT NOT NULL DEFAULT 0,
  "actual_micro_usd" BIGINT,
  "infra_micro_usd" BIGINT NOT NULL DEFAULT 0,
  "reconciliation_status" VARCHAR(24) NOT NULL DEFAULT 'ESTIMATED',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "provider_cost_records_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "provider_cost_records_ws_prov_idx" ON "provider_cost_records"("workspace_id", "provider", "created_at");

CREATE TABLE IF NOT EXISTS "payment_transactions" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "provider" VARCHAR(32) NOT NULL,
  "external_txn_id" VARCHAR(160),
  "kind" VARCHAR(32) NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "amount_minor" INTEGER NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "is_simulated" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_transactions_idem_key" ON "payment_transactions"("idempotency_key");
CREATE INDEX IF NOT EXISTS "payment_transactions_ws_created_idx" ON "payment_transactions"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "billing_invoices" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "invoice_number" VARCHAR(64) NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "subtotal_minor" INTEGER NOT NULL,
  "tax_minor" INTEGER NOT NULL DEFAULT 0,
  "total_minor" INTEGER NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "line_items_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "billing_invoices_num_key" ON "billing_invoices"("invoice_number");
CREATE INDEX IF NOT EXISTS "billing_invoices_ws_issued_idx" ON "billing_invoices"("workspace_id", "issued_at");

CREATE TABLE IF NOT EXISTS "refunds" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "payment_txn_id" UUID NOT NULL,
  "external_refund_id" VARCHAR(160),
  "amount_minor" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "refunds_ws_created_idx" ON "refunds"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
  "id" UUID NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "external_event_id" VARCHAR(160) NOT NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "signature_valid" BOOLEAN NOT NULL,
  "payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "processed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_webhook_events_prov_ext_key"
  ON "payment_webhook_events"("provider", "external_event_id");

CREATE TABLE IF NOT EXISTS "billing_audit_events" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "actor_user_id" UUID,
  "event_type" VARCHAR(64) NOT NULL,
  "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_audit_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "billing_audit_events_ws_created_idx" ON "billing_audit_events"("workspace_id", "created_at");

-- Permissions for zunowave_app (immutable append-only credit_ledger_entries & billing_audit_events)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "subscription_plans",
  "plan_versions",
  "feature_entitlements",
  "usage_price_versions",
  "billing_customers",
  "subscriptions",
  "credit_wallets",
  "credit_grants",
  "credit_reservations",
  "usage_events",
  "provider_cost_records",
  "payment_transactions",
  "billing_invoices",
  "refunds",
  "payment_webhook_events"
TO zunowave_app;

GRANT SELECT, INSERT ON TABLE
  "credit_ledger_entries",
  "billing_audit_events"
TO zunowave_app;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'billing_customers',
    'subscriptions',
    'credit_wallets',
    'credit_grants',
    'credit_ledger_entries',
    'credit_reservations',
    'usage_events',
    'provider_cost_records',
    'payment_transactions',
    'billing_invoices',
    'refunds',
    'billing_audit_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
