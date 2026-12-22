-- CreateTable
CREATE TABLE "agent_workflow_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "created_by_id" UUID NOT NULL,
    "objective" VARCHAR(500) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'PLANNED',
    "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "plan_json" JSONB NOT NULL DEFAULT '[]',
    "context_snapshot" JSONB NOT NULL DEFAULT '{}',
    "consolidated_result" JSONB,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_duration_ms" INTEGER NOT NULL DEFAULT 0,
    "failure_reason" TEXT,
    "human_decision_by_id" UUID,
    "human_decision_note" TEXT,
    "human_decided_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_workflow_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_task_executions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_run_id" UUID NOT NULL,
    "agent_id" VARCHAR(64) NOT NULL,
    "agent_name" VARCHAR(120) NOT NULL,
    "step_order" INTEGER NOT NULL,
    "depends_on" JSONB NOT NULL DEFAULT '[]',
    "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 2,
    "timeout_ms" INTEGER NOT NULL DEFAULT 25000,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "input_metadata" JSONB NOT NULL DEFAULT '{}',
    "output_metadata" JSONB NOT NULL DEFAULT '{}',
    "output_data" JSONB,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_task_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_workflow_runs_workspace_id_status_created_at_idx" ON "agent_workflow_runs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "agent_workflow_runs_workspace_id_project_id_created_at_idx" ON "agent_workflow_runs"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_task_executions_workspace_id_workflow_run_id_step_ord_idx" ON "agent_task_executions"("workspace_id", "workflow_run_id", "step_order");

-- CreateIndex
CREATE INDEX "agent_task_executions_workspace_id_agent_id_status_idx" ON "agent_task_executions"("workspace_id", "agent_id", "status");

-- AddForeignKey
ALTER TABLE "agent_workflow_runs" ADD CONSTRAINT "agent_workflow_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_task_executions" ADD CONSTRAINT "agent_task_executions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_task_executions" ADD CONSTRAINT "agent_task_executions_workflow_run_id_fkey" FOREIGN KEY ("workflow_run_id") REFERENCES "agent_workflow_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "agent_workflow_runs",
  "agent_task_executions"
TO zunowave_app;

ALTER TABLE "agent_workflow_runs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "agent_workflow_runs_workspace_isolation" ON "agent_workflow_runs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "agent_task_executions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "agent_task_executions_workspace_isolation" ON "agent_task_executions"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
