-- CreateTable
CREATE TABLE "social_accounts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "external_account_id" VARCHAR(160) NOT NULL,
    "account_handle" VARCHAR(160) NOT NULL DEFAULT '',
    "display_name" VARCHAR(160) NOT NULL,
    "account_type" VARCHAR(32) NOT NULL DEFAULT 'BUSINESS',
    "avatar_url" VARCHAR(512),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_account_connections" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "social_account_id" UUID NOT NULL,
    "connected_by_id" UUID NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    "granted_scopes" JSONB NOT NULL DEFAULT '[]',
    "last_verified_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "last_error" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_account_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_account_credentials" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "encrypted_access_token" TEXT NOT NULL,
    "encrypted_refresh_token" TEXT,
    "iv_hex" VARCHAR(64) NOT NULL,
    "auth_tag_hex" VARCHAR(64) NOT NULL,
    "refresh_iv_hex" VARCHAR(64),
    "refresh_auth_tag_hex" VARCHAR(64),
    "key_version" INTEGER NOT NULL DEFAULT 1,
    "access_expires_at" TIMESTAMP(3),
    "refresh_expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_account_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_capabilities" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "supports_video" BOOLEAN NOT NULL DEFAULT false,
    "supports_image" BOOLEAN NOT NULL DEFAULT false,
    "supports_text" BOOLEAN NOT NULL DEFAULT false,
    "supports_native_schedule" BOOLEAN NOT NULL DEFAULT false,
    "supports_delete" BOOLEAN NOT NULL DEFAULT false,
    "max_duration_sec" INTEGER NOT NULL DEFAULT 60,
    "max_file_size_mb" INTEGER NOT NULL DEFAULT 512,
    "refreshed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_capabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_audit_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "connection_id" UUID,
    "publishing_job_id" UUID,
    "event_type" VARCHAR(64) NOT NULL,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publishing_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "social_accounts_workspace_id_platform_idx" ON "social_accounts"("workspace_id", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "social_accounts_workspace_id_platform_external_account_id_key" ON "social_accounts"("workspace_id", "platform", "external_account_id");

-- CreateIndex
CREATE INDEX "social_account_connections_workspace_id_status_idx" ON "social_account_connections"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "social_account_credentials_connection_id_key" ON "social_account_credentials"("connection_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_capabilities_connection_id_key" ON "platform_capabilities"("connection_id");

-- CreateIndex
CREATE INDEX "publishing_audit_events_workspace_id_created_at_idx" ON "publishing_audit_events"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "publishing_audit_events_workspace_id_connection_id_idx" ON "publishing_audit_events"("workspace_id", "connection_id");

-- AddForeignKey
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_account_connections" ADD CONSTRAINT "social_account_connections_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_account_connections" ADD CONSTRAINT "social_account_connections_social_account_id_fkey" FOREIGN KEY ("social_account_id") REFERENCES "social_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_account_credentials" ADD CONSTRAINT "social_account_credentials_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_account_credentials" ADD CONSTRAINT "social_account_credentials_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "social_account_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_capabilities" ADD CONSTRAINT "platform_capabilities_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_capabilities" ADD CONSTRAINT "platform_capabilities_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "social_account_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_audit_events" ADD CONSTRAINT "publishing_audit_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "social_accounts",
  "social_account_connections",
  "social_account_credentials",
  "platform_capabilities",
  "publishing_audit_events"
TO zunowave_app;

ALTER TABLE "social_accounts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "social_accounts_workspace_isolation" ON "social_accounts"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "social_account_connections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "social_account_connections_workspace_isolation" ON "social_account_connections"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "social_account_credentials" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "social_account_credentials_workspace_isolation" ON "social_account_credentials"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "platform_capabilities" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "platform_capabilities_workspace_isolation" ON "platform_capabilities"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "publishing_audit_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_audit_events_workspace_isolation" ON "publishing_audit_events"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
