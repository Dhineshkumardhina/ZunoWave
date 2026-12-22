-- CreateTable
CREATE TABLE "generation_providers" (
    "id" UUID NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_models" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "model_key" VARCHAR(80) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "cost_per_sec_usd" DOUBLE PRECISION NOT NULL DEFAULT 0.05,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_requests" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "created_by_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "model_id" UUID NOT NULL,
    "mode" VARCHAR(32) NOT NULL,
    "prompt_sanitized" TEXT NOT NULL,
    "aspect_ratio" VARCHAR(16) NOT NULL DEFAULT '16:9',
    "resolution" VARCHAR(16) NOT NULL DEFAULT '720p',
    "duration_sec" INTEGER NOT NULL DEFAULT 5,
    "generate_audio" BOOLEAN NOT NULL DEFAULT false,
    "source_asset_id" UUID,
    "moderation_status" VARCHAR(32) NOT NULL DEFAULT 'PASSED',
    "request_payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "model_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128),
    "provider_job_id" VARCHAR(160),
    "bullmq_job_id" VARCHAR(128),
    "status" VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "error_category" VARCHAR(48),
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_video_assets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "provider_key" VARCHAR(64) NOT NULL,
    "model_key" VARCHAR(80) NOT NULL,
    "duration_sec" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "has_audio" BOOLEAN NOT NULL DEFAULT false,
    "provenance_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_video_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_usages" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "provider_key" VARCHAR(64) NOT NULL,
    "model_key" VARCHAR(80) NOT NULL,
    "seconds_used" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credits_used" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_costs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'USD',
    "status" VARCHAR(24) NOT NULL DEFAULT 'RESERVED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_costs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "generation_providers_key_key" ON "generation_providers"("key");

-- CreateIndex
CREATE UNIQUE INDEX "generation_models_model_key_key" ON "generation_models"("model_key");

-- CreateIndex
CREATE INDEX "generation_models_provider_id_idx" ON "generation_models"("provider_id");

-- CreateIndex
CREATE INDEX "generation_requests_workspace_id_created_at_idx" ON "generation_requests"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "generation_jobs_workspace_id_status_created_at_idx" ON "generation_jobs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "generation_jobs_provider_job_id_idx" ON "generation_jobs"("provider_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "generation_jobs_workspace_id_idempotency_key_key" ON "generation_jobs"("workspace_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "generated_video_assets_workspace_id_job_id_idx" ON "generated_video_assets"("workspace_id", "job_id");

-- CreateIndex
CREATE INDEX "generation_usages_workspace_id_created_at_idx" ON "generation_usages"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "generation_usages_workspace_id_user_id_created_at_idx" ON "generation_usages"("workspace_id", "user_id", "created_at");

-- CreateIndex
CREATE INDEX "generation_costs_workspace_id_status_created_at_idx" ON "generation_costs"("workspace_id", "status", "created_at");

-- AddForeignKey
ALTER TABLE "generation_models" ADD CONSTRAINT "generation_models_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "generation_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_requests" ADD CONSTRAINT "generation_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_requests" ADD CONSTRAINT "generation_requests_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "generation_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_requests" ADD CONSTRAINT "generation_requests_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "generation_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "generation_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "generation_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "generation_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_video_assets" ADD CONSTRAINT "generated_video_assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_video_assets" ADD CONSTRAINT "generated_video_assets_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_usages" ADD CONSTRAINT "generation_usages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_usages" ADD CONSTRAINT "generation_usages_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_costs" ADD CONSTRAINT "generation_costs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_costs" ADD CONSTRAINT "generation_costs_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "generation_providers",
  "generation_models",
  "generation_requests",
  "generation_jobs",
  "generated_video_assets",
  "generation_usages",
  "generation_costs"
TO zunowave_app;

ALTER TABLE "generation_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generation_requests_workspace_isolation" ON "generation_requests"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "generation_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generation_jobs_workspace_isolation" ON "generation_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "generated_video_assets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generated_video_assets_workspace_isolation" ON "generated_video_assets"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "generation_usages" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generation_usages_workspace_isolation" ON "generation_usages"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "generation_costs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generation_costs_workspace_isolation" ON "generation_costs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
