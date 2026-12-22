-- CreateTable
CREATE TABLE "quality_policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "project_type" VARCHAR(40) NOT NULL DEFAULT 'DEFAULT',
    "target_platform" VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
    "thresholds_json" JSONB NOT NULL DEFAULT '{}',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quality_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_quality_assessments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "language_variant_id" UUID,
    "policy_id" UUID,
    "created_by_id" UUID NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "content_snapshot_hash" VARCHAR(128) NOT NULL DEFAULT '',
    "overall_score" DOUBLE PRECISION,
    "gate_status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "measurements_json" JSONB NOT NULL DEFAULT '{}',
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_quality_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_issues" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "dimension" VARCHAR(32) NOT NULL,
    "check_code" VARCHAR(64) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "measured_value" VARCHAR(160) NOT NULL,
    "expected_threshold" VARCHAR(160) NOT NULL,
    "timestamp_range" VARCHAR(64),
    "evidence" TEXT NOT NULL,
    "suggested_correction" TEXT NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'OPEN',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quality_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quality_policies_workspace_id_project_type_target_platform_idx" ON "quality_policies"("workspace_id", "project_type", "target_platform");

-- CreateIndex
CREATE INDEX "media_quality_assessments_workspace_id_media_asset_id_creat_idx" ON "media_quality_assessments"("workspace_id", "media_asset_id", "created_at");

-- CreateIndex
CREATE INDEX "media_quality_assessments_workspace_id_status_created_at_idx" ON "media_quality_assessments"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "quality_issues_workspace_id_assessment_id_severity_idx" ON "quality_issues"("workspace_id", "assessment_id", "severity");

-- CreateIndex
CREATE INDEX "quality_issues_workspace_id_asset_id_status_idx" ON "quality_issues"("workspace_id", "asset_id", "status");

-- AddForeignKey
ALTER TABLE "quality_policies" ADD CONSTRAINT "quality_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_quality_assessments" ADD CONSTRAINT "media_quality_assessments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_quality_assessments" ADD CONSTRAINT "media_quality_assessments_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "quality_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_issues" ADD CONSTRAINT "quality_issues_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_issues" ADD CONSTRAINT "quality_issues_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "media_quality_assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "quality_policies",
  "media_quality_assessments",
  "quality_issues"
TO zunowave_app;

ALTER TABLE "quality_policies" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "quality_policies_workspace_isolation" ON "quality_policies"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "media_quality_assessments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "media_quality_assessments_workspace_isolation" ON "media_quality_assessments"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "quality_issues" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "quality_issues_workspace_isolation" ON "quality_issues"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
