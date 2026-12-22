-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AssetCategory" AS ENUM ('VIDEOS', 'IMAGES', 'AUDIO', 'THUMBNAILS', 'BRAND_ASSETS');

-- CreateTable
CREATE TABLE "research_findings" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "topic" VARCHAR(200) NOT NULL,
    "angle" VARCHAR(400) NOT NULL,
    "trend_score" VARCHAR(32) NOT NULL DEFAULT '85/100',
    "relevance" VARCHAR(32) NOT NULL DEFAULT '90%',
    "competition" VARCHAR(32) NOT NULL DEFAULT 'Medium',
    "platform" VARCHAR(80),
    "audience" VARCHAR(160),
    "source" VARCHAR(32) NOT NULL DEFAULT 'manual',
    "saved" BOOLEAN NOT NULL DEFAULT false,
    "converted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "research_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy_slots" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "scheduled_date" VARCHAR(64) NOT NULL,
    "platform" VARCHAR(64) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "audience" VARCHAR(160) NOT NULL,
    "pillar" VARCHAR(160),
    "campaign" VARCHAR(160),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "strategy_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "script_scenes" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 1,
    "index_label" VARCHAR(32) NOT NULL,
    "time_range" VARCHAR(32) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "visual_direction" TEXT NOT NULL,
    "narration" TEXT NOT NULL,
    "dialogue" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "script_scenes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "category" "AssetCategory" NOT NULL DEFAULT 'VIDEOS',
    "folder_name" VARCHAR(120) NOT NULL DEFAULT 'General',
    "mime_type" VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
    "byte_size" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(32) NOT NULL DEFAULT 'Pending',
    "storage_key" VARCHAR(512),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_gates" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_gates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_comments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "approval_gate_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "timecode" VARCHAR(32) NOT NULL DEFAULT '00:00',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "operation" VARCHAR(64) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "input_chars" INTEGER NOT NULL DEFAULT 0,
    "output_chars" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(32) NOT NULL,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "research_findings_workspace_id_created_at_idx" ON "research_findings"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "research_findings_workspace_id_saved_idx" ON "research_findings"("workspace_id", "saved");

-- CreateIndex
CREATE INDEX "strategy_slots_workspace_id_platform_idx" ON "strategy_slots"("workspace_id", "platform");

-- CreateIndex
CREATE INDEX "script_scenes_workspace_id_project_id_position_idx" ON "script_scenes"("workspace_id", "project_id", "position");

-- CreateIndex
CREATE INDEX "assets_workspace_id_category_deleted_at_idx" ON "assets"("workspace_id", "category", "deleted_at");

-- CreateIndex
CREATE INDEX "approval_gates_workspace_id_status_idx" ON "approval_gates"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_gates_workspace_id_project_id_key" ON "approval_gates"("workspace_id", "project_id");

-- CreateIndex
CREATE INDEX "review_comments_workspace_id_approval_gate_id_created_at_idx" ON "review_comments"("workspace_id", "approval_gate_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_usage_logs_workspace_id_created_at_idx" ON "ai_usage_logs"("workspace_id", "created_at");

-- AddForeignKey
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_slots" ADD CONSTRAINT "strategy_slots_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_scenes" ADD CONSTRAINT "script_scenes_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_scenes" ADD CONSTRAINT "script_scenes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_gates" ADD CONSTRAINT "approval_gates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_gates" ADD CONSTRAINT "approval_gates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_approval_gate_id_fkey" FOREIGN KEY ("approval_gate_id") REFERENCES "approval_gates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Grant runtime role access to new domain tables
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "research_findings",
  "strategy_slots",
  "script_scenes",
  "assets",
  "approval_gates",
  "review_comments",
  "ai_usage_logs"
TO zunowave_app;

-- Enable fail-closed PostgreSQL Row-Level Security on all new tenant-scoped tables
ALTER TABLE "research_findings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "research_findings_workspace_isolation" ON "research_findings"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "strategy_slots" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "strategy_slots_workspace_isolation" ON "strategy_slots"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "script_scenes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "script_scenes_workspace_isolation" ON "script_scenes"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assets_workspace_isolation" ON "assets"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "approval_gates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "approval_gates_workspace_isolation" ON "approval_gates"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "review_comments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "review_comments_workspace_isolation" ON "review_comments"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "ai_usage_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ai_usage_logs_workspace_isolation" ON "ai_usage_logs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
