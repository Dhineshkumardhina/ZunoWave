-- CreateTable
CREATE TABLE "video_scene_items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "script_version_id" UUID,
    "created_by_id" UUID NOT NULL,
    "scene_number" INTEGER NOT NULL,
    "duration_sec" INTEGER NOT NULL DEFAULT 5,
    "narrative_purpose" VARCHAR(300) NOT NULL,
    "visual_description" TEXT NOT NULL,
    "camera_direction" VARCHAR(200) NOT NULL DEFAULT 'Medium eye-level tracking shot',
    "lighting" VARCHAR(160) NOT NULL DEFAULT 'Soft natural key light',
    "environment" VARCHAR(200) NOT NULL DEFAULT 'Modern creative studio',
    "subject_details" VARCHAR(300) NOT NULL DEFAULT 'Primary presenter and product',
    "mood" VARCHAR(120) NOT NULL DEFAULT 'Confident & crisp',
    "transition_type" VARCHAR(32) NOT NULL DEFAULT 'fade',
    "generation_prompt" TEXT NOT NULL,
    "negative_prompt" TEXT,
    "consistency_profile" JSONB NOT NULL DEFAULT '{}',
    "reference_asset_ids" JSONB NOT NULL DEFAULT '[]',
    "voiceover" TEXT NOT NULL DEFAULT '',
    "dialogue" TEXT,
    "subtitle_text" TEXT NOT NULL DEFAULT '',
    "aspect_ratio" VARCHAR(16) NOT NULL DEFAULT '16:9',
    "target_resolution" VARCHAR(16) NOT NULL DEFAULT '720p',
    "provider_key" VARCHAR(32) NOT NULL DEFAULT 'runway',
    "model_key" VARCHAR(80) NOT NULL DEFAULT 'gen4_turbo',
    "generation_status" VARCHAR(32) NOT NULL DEFAULT 'PLANNED',
    "review_status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "active_job_id" UUID,
    "active_media_asset_id" UUID,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_scene_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "video_scene_items_workspace_id_project_id_scene_number_idx" ON "video_scene_items"("workspace_id", "project_id", "scene_number");

-- AddForeignKey
ALTER TABLE "video_scene_items" ADD CONSTRAINT "video_scene_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "video_scene_items"
TO zunowave_app;

ALTER TABLE "video_scene_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "video_scene_items_workspace_isolation" ON "video_scene_items"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
