-- CreateTable
CREATE TABLE "audio_transcripts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "project_id" UUID,
    "created_by_id" UUID NOT NULL,
    "language" VARCHAR(24) NOT NULL DEFAULT 'en-US',
    "detected_language" VARCHAR(24),
    "stt_provider" VARCHAR(48) NOT NULL,
    "execution_mode" VARCHAR(32) NOT NULL,
    "full_text" TEXT NOT NULL DEFAULT '',
    "segments_json" JSONB NOT NULL DEFAULT '[]',
    "silences_json" JSONB NOT NULL DEFAULT '[]',
    "vad_regions_json" JSONB NOT NULL DEFAULT '[]',
    "word_count" INTEGER NOT NULL DEFAULT 0,
    "avg_confidence" DOUBLE PRECISION,
    "processing_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audio_transcripts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audio_transcripts_workspace_id_media_asset_id_created_at_idx" ON "audio_transcripts"("workspace_id", "media_asset_id", "created_at");

-- CreateIndex
CREATE INDEX "audio_transcripts_workspace_id_project_id_created_at_idx" ON "audio_transcripts"("workspace_id", "project_id", "created_at");

-- AddForeignKey
ALTER TABLE "audio_transcripts" ADD CONSTRAINT "audio_transcripts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "audio_transcripts" TO zunowave_app;

ALTER TABLE "audio_transcripts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audio_transcripts_workspace_isolation" ON "audio_transcripts"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
