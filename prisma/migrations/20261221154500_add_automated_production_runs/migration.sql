-- CreateTable
CREATE TABLE "automated_production_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128),
    "objective" VARCHAR(500) NOT NULL,
    "content_style" VARCHAR(64) NOT NULL DEFAULT 'Marketing Video',
    "aspect_ratio" VARCHAR(16) NOT NULL DEFAULT '16:9',
    "resolution" VARCHAR(16) NOT NULL DEFAULT '720p',
    "provider_key" VARCHAR(32) NOT NULL DEFAULT 'runway',
    "model_key" VARCHAR(80) NOT NULL DEFAULT 'gen4_turbo',
    "status" VARCHAR(48) NOT NULL DEFAULT 'PLANNING',
    "current_step" INTEGER NOT NULL DEFAULT 1,
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost_authorized" BOOLEAN NOT NULL DEFAULT false,
    "cost_authorized_by_id" UUID,
    "cost_authorized_at" TIMESTAMP(3),
    "plan_approved" BOOLEAN NOT NULL DEFAULT false,
    "agent_workflow_run_id" UUID,
    "render_job_id" UUID,
    "final_asset_id" UUID,
    "subtitle_srt" TEXT,
    "qa_report_json" JSONB NOT NULL DEFAULT '{}',
    "step_history_json" JSONB NOT NULL DEFAULT '[]',
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automated_production_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automated_production_runs_workspace_id_project_id_created_a_idx" ON "automated_production_runs"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE INDEX "automated_production_runs_workspace_id_status_created_at_idx" ON "automated_production_runs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "automated_production_runs_workspace_id_idempotency_key_key" ON "automated_production_runs"("workspace_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "automated_production_runs" ADD CONSTRAINT "automated_production_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "automated_production_runs"
TO zunowave_app;

ALTER TABLE "automated_production_runs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "automated_production_runs_workspace_isolation" ON "automated_production_runs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
