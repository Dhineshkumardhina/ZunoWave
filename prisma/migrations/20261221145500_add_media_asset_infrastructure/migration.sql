-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "uploaded_by_id" UUID NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "media_type" VARCHAR(16) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "byte_size" INTEGER NOT NULL DEFAULT 0,
    "uploaded_bytes" INTEGER NOT NULL DEFAULT 0,
    "upload_status" VARCHAR(32) NOT NULL DEFAULT 'INITIATED',
    "lifecycle_status" VARCHAR(32) NOT NULL DEFAULT 'QUARANTINED',
    "scan_status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "storage_key" VARCHAR(512) NOT NULL,
    "sha256" VARCHAR(64),
    "duration_sec" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "sample_rate" INTEGER,
    "channels" INTEGER,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_asset_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "byte_size" INTEGER NOT NULL DEFAULT 0,
    "sha256" VARCHAR(64),
    "mime_type" VARCHAR(120) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_asset_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_processing_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "job_type" VARCHAR(40) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "bullmq_job_id" VARCHAR(128),
    "idempotency_key" VARCHAR(128),
    "result_json" JSONB NOT NULL DEFAULT '{}',
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_processing_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_assets_workspace_id_lifecycle_status_deleted_at_idx" ON "media_assets"("workspace_id", "lifecycle_status", "deleted_at");

-- CreateIndex
CREATE INDEX "media_assets_workspace_id_project_id_deleted_at_idx" ON "media_assets"("workspace_id", "project_id", "deleted_at");

-- CreateIndex
CREATE INDEX "media_asset_versions_workspace_id_media_asset_id_idx" ON "media_asset_versions"("workspace_id", "media_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_asset_versions_workspace_id_media_asset_id_version_nu_key" ON "media_asset_versions"("workspace_id", "media_asset_id", "version_number");

-- CreateIndex
CREATE INDEX "media_processing_jobs_workspace_id_media_asset_id_job_type_idx" ON "media_processing_jobs"("workspace_id", "media_asset_id", "job_type");

-- CreateIndex
CREATE INDEX "media_processing_jobs_workspace_id_status_created_at_idx" ON "media_processing_jobs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_processing_jobs_workspace_id_idempotency_key_key" ON "media_processing_jobs"("workspace_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_asset_versions" ADD CONSTRAINT "media_asset_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_asset_versions" ADD CONSTRAINT "media_asset_versions_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_processing_jobs" ADD CONSTRAINT "media_processing_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_processing_jobs" ADD CONSTRAINT "media_processing_jobs_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "media_assets",
  "media_asset_versions",
  "media_processing_jobs"
TO zunowave_app;

ALTER TABLE "media_assets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "media_assets_workspace_isolation" ON "media_assets"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "media_asset_versions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "media_asset_versions_workspace_isolation" ON "media_asset_versions"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "media_processing_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "media_processing_jobs_workspace_isolation" ON "media_processing_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
