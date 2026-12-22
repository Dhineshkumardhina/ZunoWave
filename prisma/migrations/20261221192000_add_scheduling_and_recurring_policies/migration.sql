-- CreateTable
CREATE TABLE "publishing_schedules" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "publishing_job_id" UUID NOT NULL,
    "scheduled_at_utc" TIMESTAMP(3) NOT NULL,
    "user_timezone" VARCHAR(64) NOT NULL,
    "local_wall_time" VARCHAR(40) NOT NULL,
    "dst_notice" VARCHAR(200),
    "status" VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED',
    "bullmq_job_id" VARCHAR(128),
    "lease_owner" VARCHAR(80),
    "lease_expires_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "publishing_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_schedule_policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "authorized_by_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "cron_expression" VARCHAR(64) NOT NULL,
    "user_timezone" VARCHAR(64) NOT NULL,
    "permitted_account_ids_json" JSONB NOT NULL DEFAULT '[]',
    "content_scope" VARCHAR(160) NOT NULL,
    "max_executions" INTEGER NOT NULL DEFAULT 10,
    "executed_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_schedule_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_notifications" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "publishing_job_id" UUID,
    "type" VARCHAR(48) NOT NULL,
    "message" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publishing_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "publishing_schedules_publishing_job_id_key" ON "publishing_schedules"("publishing_job_id");

-- CreateIndex
CREATE INDEX "publishing_schedules_workspace_id_status_scheduled_at_utc_idx" ON "publishing_schedules"("workspace_id", "status", "scheduled_at_utc");

-- CreateIndex
CREATE INDEX "recurring_schedule_policies_workspace_id_status_idx" ON "recurring_schedule_policies"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "publishing_notifications_workspace_id_read_created_at_idx" ON "publishing_notifications"("workspace_id", "read", "created_at");

-- AddForeignKey
ALTER TABLE "publishing_schedules" ADD CONSTRAINT "publishing_schedules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_schedules" ADD CONSTRAINT "publishing_schedules_publishing_job_id_fkey" FOREIGN KEY ("publishing_job_id") REFERENCES "publishing_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_schedule_policies" ADD CONSTRAINT "recurring_schedule_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publishing_notifications" ADD CONSTRAINT "publishing_notifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "publishing_schedules",
  "recurring_schedule_policies",
  "publishing_notifications"
TO zunowave_app;

ALTER TABLE "publishing_schedules" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_schedules_workspace_isolation" ON "publishing_schedules"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "recurring_schedule_policies" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "recurring_schedule_policies_workspace_isolation" ON "recurring_schedule_policies"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "publishing_notifications" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "publishing_notifications_workspace_isolation" ON "publishing_notifications"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
