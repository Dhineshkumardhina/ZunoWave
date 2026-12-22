-- CreateTable
CREATE TABLE "translation_glossary_terms" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "source_term" VARCHAR(160) NOT NULL,
    "target_term" VARCHAR(160) NOT NULL,
    "target_locale" VARCHAR(24) NOT NULL,
    "do_not_translate" BOOLEAN NOT NULL DEFAULT false,
    "notes" VARCHAR(300),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "translation_glossary_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "language_variants" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "source_video_asset_id" UUID,
    "source_transcript_id" UUID,
    "created_by_id" UUID NOT NULL,
    "language_code" VARCHAR(24) NOT NULL,
    "region_preference" VARCHAR(64),
    "source_language" VARCHAR(24) NOT NULL DEFAULT 'en-US',
    "localized_script" TEXT NOT NULL DEFAULT '',
    "translated_segments" JSONB NOT NULL DEFAULT '[]',
    "translation_status" VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    "translation_exec_mode" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "speaker_voice_map_json" JSONB NOT NULL DEFAULT '{}',
    "voice_profile_id" UUID,
    "generated_audio_asset_id" UUID,
    "subtitle_srt" TEXT,
    "subtitle_vtt" TEXT,
    "rendered_video_asset_id" UUID,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost_authorized" BOOLEAN NOT NULL DEFAULT false,
    "quality_report_json" JSONB NOT NULL DEFAULT '{}',
    "approval_status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "native_speaker_reviewed" BOOLEAN NOT NULL DEFAULT false,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "language_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dubbing_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "language_variant_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'AWAITING_AUTHORIZATION',
    "current_stage" VARCHAR(48) NOT NULL DEFAULT 'PLANNED',
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost_authorized" BOOLEAN NOT NULL DEFAULT false,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dubbing_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "translation_glossary_terms_workspace_id_target_locale_idx" ON "translation_glossary_terms"("workspace_id", "target_locale");

-- CreateIndex
CREATE UNIQUE INDEX "translation_glossary_terms_workspace_id_source_term_target__key" ON "translation_glossary_terms"("workspace_id", "source_term", "target_locale");

-- CreateIndex
CREATE INDEX "language_variants_workspace_id_project_id_approval_status_idx" ON "language_variants"("workspace_id", "project_id", "approval_status");

-- CreateIndex
CREATE UNIQUE INDEX "language_variants_workspace_id_project_id_language_code_key" ON "language_variants"("workspace_id", "project_id", "language_code");

-- CreateIndex
CREATE INDEX "dubbing_jobs_workspace_id_language_variant_id_created_at_idx" ON "dubbing_jobs"("workspace_id", "language_variant_id", "created_at");

-- AddForeignKey
ALTER TABLE "translation_glossary_terms" ADD CONSTRAINT "translation_glossary_terms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "language_variants" ADD CONSTRAINT "language_variants_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dubbing_jobs" ADD CONSTRAINT "dubbing_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dubbing_jobs" ADD CONSTRAINT "dubbing_jobs_language_variant_id_fkey" FOREIGN KEY ("language_variant_id") REFERENCES "language_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "translation_glossary_terms",
  "language_variants",
  "dubbing_jobs"
TO zunowave_app;

ALTER TABLE "translation_glossary_terms" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "translation_glossary_terms_workspace_isolation" ON "translation_glossary_terms"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "language_variants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "language_variants_workspace_isolation" ON "language_variants"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "dubbing_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "dubbing_jobs_workspace_isolation" ON "dubbing_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
