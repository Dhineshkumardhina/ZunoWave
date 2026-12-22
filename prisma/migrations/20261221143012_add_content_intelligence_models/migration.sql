-- AlterTable
ALTER TABLE "research_findings" ADD COLUMN     "citations" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "confidence_score" INTEGER NOT NULL DEFAULT 65,
ADD COLUMN     "source_type" VARCHAR(64) NOT NULL DEFAULT 'MODEL_SYNTHESIS_NO_LIVE_WEB',
ADD COLUMN     "summary" TEXT;

-- CreateTable
CREATE TABLE "brand_contexts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "brand_name" VARCHAR(160) NOT NULL DEFAULT 'ZunoWave Studio',
    "brand_voice" VARCHAR(300) NOT NULL DEFAULT 'Authoritative, clear, and creator-friendly',
    "guidelines" TEXT NOT NULL DEFAULT '',
    "target_audience" VARCHAR(300) NOT NULL DEFAULT 'Marketing Leads & Creators',
    "preferred_vocab" JSONB NOT NULL DEFAULT '[]',
    "restricted_vocab" JSONB NOT NULL DEFAULT '[]',
    "content_prefs" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brand_contexts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_briefs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "objective" VARCHAR(300) NOT NULL,
    "target_audience" VARCHAR(200) NOT NULL,
    "platform" VARCHAR(80) NOT NULL,
    "language" VARCHAR(64) NOT NULL DEFAULT 'English',
    "format" VARCHAR(80) NOT NULL,
    "duration" VARCHAR(64) NOT NULL,
    "tone" VARCHAR(120) NOT NULL,
    "structured_brief" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_briefs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_strategy_plans" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "objective" VARCHAR(300) NOT NULL,
    "audience_positioning" TEXT NOT NULL,
    "pillars" JSONB NOT NULL DEFAULT '[]',
    "themes" JSONB NOT NULL DEFAULT '[]',
    "platform_strategies" JSONB NOT NULL DEFAULT '[]',
    "campaigns" JSONB NOT NULL DEFAULT '[]',
    "calendar_suggestions" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_strategy_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "script_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "format" VARCHAR(80) NOT NULL,
    "hook" TEXT NOT NULL,
    "cta" TEXT NOT NULL,
    "captions" JSONB NOT NULL DEFAULT '[]',
    "broll_suggestions" JSONB NOT NULL DEFAULT '[]',
    "scenes_json" JSONB NOT NULL DEFAULT '[]',
    "quality_score" INTEGER NOT NULL DEFAULT 0,
    "quality_notes" JSONB NOT NULL DEFAULT '[]',
    "approval_required" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "script_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repurposed_outputs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "source_type" VARCHAR(64) NOT NULL,
    "target_platform" VARCHAR(64) NOT NULL,
    "target_format" VARCHAR(80) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "hook" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "scenes_json" JSONB NOT NULL DEFAULT '[]',
    "cta" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repurposed_outputs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "brand_contexts_workspace_id_key" ON "brand_contexts"("workspace_id");

-- CreateIndex
CREATE INDEX "content_briefs_workspace_id_project_id_version_idx" ON "content_briefs"("workspace_id", "project_id", "version");

-- CreateIndex
CREATE INDEX "content_strategy_plans_workspace_id_created_at_idx" ON "content_strategy_plans"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "script_versions_workspace_id_project_id_created_at_idx" ON "script_versions"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "script_versions_workspace_id_project_id_version_number_key" ON "script_versions"("workspace_id", "project_id", "version_number");

-- CreateIndex
CREATE INDEX "repurposed_outputs_workspace_id_target_platform_created_at_idx" ON "repurposed_outputs"("workspace_id", "target_platform", "created_at");

-- AddForeignKey
ALTER TABLE "brand_contexts" ADD CONSTRAINT "brand_contexts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_strategy_plans" ADD CONSTRAINT "content_strategy_plans_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repurposed_outputs" ADD CONSTRAINT "repurposed_outputs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "brand_contexts",
  "content_briefs",
  "content_strategy_plans",
  "script_versions",
  "repurposed_outputs"
TO zunowave_app;

ALTER TABLE "brand_contexts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "brand_contexts_workspace_isolation" ON "brand_contexts"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "content_briefs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "content_briefs_workspace_isolation" ON "content_briefs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "content_strategy_plans" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "content_strategy_plans_workspace_isolation" ON "content_strategy_plans"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "script_versions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "script_versions_workspace_isolation" ON "script_versions"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "repurposed_outputs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "repurposed_outputs_workspace_isolation" ON "repurposed_outputs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
