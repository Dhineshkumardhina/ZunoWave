-- CreateTable
CREATE TABLE "publishing_campaigns" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "publishing_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_authorizations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "authorized_by_id" UUID NOT NULL,
    "platform_variant_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "content_snapshot_hash" VARCHAR(128) NOT NULL,
    "metadata_snapshot_json" JSONB NOT NULL DEFAULT '{}',
    "privacy_status" VARCHAR(24) NOT NULL DEFAULT 'private',
    "scheduled_at_utc" TIMESTAMP(3),
    "authorized_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "publishing_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "campaign_id" UUID,
    "authorization_id" UUID,
    "platform_variant_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "content_snapshot_hash" VARCHAR(128) NOT NULL,
    "privacy_status" VARCHAR(24) NOT NULL DEFAULT 'private',
    "status" VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "upload_progress_pct" INTEGER NOT NULL DEFAULT 0,
    "external_container_id" VARCHAR(160),
    "external_post_id" VARCHAR(160),
    "external_post_url" VARCHAR(512),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "retry_after_sec" INTEGER,
    "last_error_code" VARCHAR(64),
    "last_error_message" TEXT,
    "bullmq_job_id" VARCHAR(128),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "publishing_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_attempts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "publishing_job_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "http_status" INTEGER,
    "normalized_error_code" VARCHAR(64),
    "error_detail" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "publishing_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "published_contents" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "publishing_job_id" UUID NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "external_post_id" VARCHAR(160) NOT NULL,
    "external_url" VARCHAR(512),
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_externally_at" TIMESTAMP(3),

    CONSTRAINT "published_contents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "publishing_campaigns_workspace_id_project_id_created_at_idx" ON "publishing_campaigns"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE INDEX "publishing_authorizations_workspace_id_platform_variant_id_idx" ON "publishing_authorizations"("workspace_id", "platform_variant_id");

-- CreateIndex
CREATE INDEX "publishing_jobs_workspace_id_status_created_at_idx" ON "publishing_jobs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "publishing_jobs_workspace_id_campaign_id_idx" ON "publishing_jobs"("workspace_id", "campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "publishing_jobs_workspace_id_idempotency_key_key" ON "publishing_jobs"("workspace_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "publishing_attempts_workspace_id_publishing_job_id_idx" ON "publishing_attempts"("workspace_id", "publishing_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "published_contents_publishing_job_id_key" ON "published_contents"("publishing_job_id");

-- CreateIndex
CREATE INDEX "published_contents_workspace_id_platform_published_at_idx" ON "published_contents"("workspace_id", "platform", "published_at");

-- AddForeignKey
ALTER TABLE "publishing_campaigns" ADD CONSTRAINT "publishing_campaigns_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_authorizations" ADD CONSTRAINT "publishing_authorizations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "publishing_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "publishing_authorizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_attempts" ADD CONSTRAINT "publishing_attempts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_attempts" ADD CONSTRAINT "publishing_attempts_publishing_job_id_fkey" FOREIGN KEY ("publishing_job_id") REFERENCES "publishing_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "published_contents" ADD CONSTRAINT "published_contents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "published_contents" ADD CONSTRAINT "published_contents_publishing_job_id_fkey" FOREIGN KEY ("publishing_job_id") REFERENCES "publishing_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "publishing_campaigns",
  "publishing_authorizations",
  "publishing_jobs",
  "publishing_attempts",
  "published_contents"
TO zunowave_app;

ALTER TABLE "publishing_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_campaigns_workspace_isolation" ON "publishing_campaigns"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "publishing_authorizations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_authorizations_workspace_isolation" ON "publishing_authorizations"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "publishing_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_jobs_workspace_isolation" ON "publishing_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "publishing_attempts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_attempts_workspace_isolation" ON "publishing_attempts"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "published_contents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "published_contents_workspace_isolation" ON "published_contents"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
