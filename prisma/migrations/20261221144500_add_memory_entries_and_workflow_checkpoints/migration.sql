-- AlterTable
ALTER TABLE "agent_workflow_runs" ADD COLUMN     "bullmq_job_id" VARCHAR(128),
ADD COLUMN     "checkpoint_wave" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "idempotency_key" VARCHAR(128);

-- CreateTable
CREATE TABLE "memory_entries" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "user_id" UUID,
    "workflow_run_id" UUID,
    "created_by_id" UUID NOT NULL,
    "scope" VARCHAR(40) NOT NULL,
    "memory_key" VARCHAR(160) NOT NULL,
    "summary" VARCHAR(500) NOT NULL DEFAULT '',
    "value_json" JSONB NOT NULL DEFAULT '{}',
    "sensitivity" VARCHAR(32) NOT NULL DEFAULT 'PUBLIC_INTERNAL',
    "trust_level" VARCHAR(32) NOT NULL DEFAULT 'UNTRUSTED_USER_DATA',
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "expires_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "memory_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "memory_entries_workspace_id_scope_deleted_at_idx" ON "memory_entries"("workspace_id", "scope", "deleted_at");

-- CreateIndex
CREATE INDEX "memory_entries_workspace_id_project_id_scope_deleted_at_idx" ON "memory_entries"("workspace_id", "project_id", "scope", "deleted_at");

-- CreateIndex
CREATE INDEX "memory_entries_workspace_id_expires_at_idx" ON "memory_entries"("workspace_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_workflow_runs_workspace_id_idempotency_key_key" ON "agent_workflow_runs"("workspace_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "memory_entries" ADD CONSTRAINT "memory_entries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "memory_entries"
TO zunowave_app;

ALTER TABLE "memory_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "memory_entries_workspace_isolation" ON "memory_entries"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
