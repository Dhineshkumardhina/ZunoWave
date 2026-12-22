-- CreateTable
CREATE TABLE "video_render_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128),
    "status" VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    "aspect_ratio" VARCHAR(16) NOT NULL DEFAULT '16:9',
    "resolution" VARCHAR(16) NOT NULL DEFAULT '1080p',
    "fps" INTEGER NOT NULL DEFAULT 30,
    "codec" VARCHAR(16) NOT NULL DEFAULT 'H264',
    "spec_json" JSONB NOT NULL DEFAULT '{}',
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "bullmq_job_id" VARCHAR(128),
    "output_asset_id" UUID,
    "thumbnail_asset_id" UUID,
    "output_metadata" JSONB NOT NULL DEFAULT '{}',
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_render_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "video_render_jobs_workspace_id_status_created_at_idx" ON "video_render_jobs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "video_render_jobs_workspace_id_idempotency_key_key" ON "video_render_jobs"("workspace_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "video_render_jobs" ADD CONSTRAINT "video_render_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "video_render_jobs"
TO zunowave_app;

ALTER TABLE "video_render_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "video_render_jobs_workspace_isolation" ON "video_render_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
