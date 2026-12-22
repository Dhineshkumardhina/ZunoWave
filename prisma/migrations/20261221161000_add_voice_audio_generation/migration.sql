-- CreateTable
CREATE TABLE "voice_profiles" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "provider_key" VARCHAR(48) NOT NULL,
    "provider_voice_id" VARCHAR(160) NOT NULL,
    "display_name" VARCHAR(160) NOT NULL,
    "locale" VARCHAR(24) NOT NULL DEFAULT 'en-US',
    "gender" VARCHAR(24) NOT NULL DEFAULT 'neutral',
    "style_tag" VARCHAR(64),
    "is_cloned" BOOLEAN NOT NULL DEFAULT false,
    "is_brand_default" BOOLEAN NOT NULL DEFAULT false,
    "consent_status" VARCHAR(24) NOT NULL DEFAULT 'NOT_REQUIRED',
    "preferences_json" JSONB NOT NULL DEFAULT '{}',
    "sample_asset_id" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_consent_records" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "voice_profile_id" UUID NOT NULL,
    "subject_name" VARCHAR(160) NOT NULL,
    "subject_email" VARCHAR(255) NOT NULL,
    "verification_method" VARCHAR(48) NOT NULL,
    "consent_text_hash" VARCHAR(128) NOT NULL,
    "spoken_phrase" VARCHAR(300),
    "approved_by_id" UUID NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" UUID,
    "revoke_reason" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_consent_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pronunciation_rules" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "term" VARCHAR(160) NOT NULL,
    "ipa_or_phonetic" VARCHAR(200) NOT NULL,
    "alias_text" VARCHAR(200),
    "locale" VARCHAR(24) NOT NULL DEFAULT 'en-US',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pronunciation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audio_generation_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "voice_profile_id" UUID,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128),
    "provider_key" VARCHAR(48) NOT NULL,
    "model_key" VARCHAR(80) NOT NULL,
    "provider_voice_id" VARCHAR(160) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'AWAITING_AUTHORIZATION',
    "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "locale" VARCHAR(24) NOT NULL DEFAULT 'en-US',
    "output_format" VARCHAR(16) NOT NULL DEFAULT 'MP3',
    "input_text" TEXT NOT NULL,
    "ssml_used" BOOLEAN NOT NULL DEFAULT false,
    "speed" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "pitch" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "emotion" VARCHAR(48),
    "segment_count" INTEGER NOT NULL DEFAULT 1,
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost_authorized" BOOLEAN NOT NULL DEFAULT false,
    "cost_authorized_by_id" UUID,
    "cost_authorized_at" TIMESTAMP(3),
    "output_asset_id" UUID,
    "bullmq_job_id" VARCHAR(128),
    "error_category" VARCHAR(48),
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audio_generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audio_usage_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "provider_key" VARCHAR(48) NOT NULL,
    "model_key" VARCHAR(80) NOT NULL,
    "characters_used" INTEGER NOT NULL DEFAULT 0,
    "seconds_generated" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estimated_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audio_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voice_profiles_workspace_id_locale_deleted_at_idx" ON "voice_profiles"("workspace_id", "locale", "deleted_at");

-- CreateIndex
CREATE INDEX "voice_profiles_workspace_id_is_brand_default_deleted_at_idx" ON "voice_profiles"("workspace_id", "is_brand_default", "deleted_at");

-- CreateIndex
CREATE INDEX "voice_consent_records_workspace_id_voice_profile_id_revoked_idx" ON "voice_consent_records"("workspace_id", "voice_profile_id", "revoked_at");

-- CreateIndex
CREATE INDEX "pronunciation_rules_workspace_id_locale_idx" ON "pronunciation_rules"("workspace_id", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "pronunciation_rules_workspace_id_term_locale_key" ON "pronunciation_rules"("workspace_id", "term", "locale");

-- CreateIndex
CREATE INDEX "audio_generation_jobs_workspace_id_status_created_at_idx" ON "audio_generation_jobs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "audio_generation_jobs_workspace_id_project_id_created_at_idx" ON "audio_generation_jobs"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "audio_generation_jobs_workspace_id_idempotency_key_key" ON "audio_generation_jobs"("workspace_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "audio_usage_logs_workspace_id_created_at_idx" ON "audio_usage_logs"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "audio_usage_logs_workspace_id_user_id_created_at_idx" ON "audio_usage_logs"("workspace_id", "user_id", "created_at");

-- AddForeignKey
ALTER TABLE "voice_profiles" ADD CONSTRAINT "voice_profiles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_consent_records" ADD CONSTRAINT "voice_consent_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_consent_records" ADD CONSTRAINT "voice_consent_records_voice_profile_id_fkey" FOREIGN KEY ("voice_profile_id") REFERENCES "voice_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pronunciation_rules" ADD CONSTRAINT "pronunciation_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audio_generation_jobs" ADD CONSTRAINT "audio_generation_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audio_generation_jobs" ADD CONSTRAINT "audio_generation_jobs_voice_profile_id_fkey" FOREIGN KEY ("voice_profile_id") REFERENCES "voice_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audio_usage_logs" ADD CONSTRAINT "audio_usage_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audio_usage_logs" ADD CONSTRAINT "audio_usage_logs_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "audio_generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "voice_profiles",
  "voice_consent_records",
  "pronunciation_rules",
  "audio_generation_jobs",
  "audio_usage_logs"
TO zunowave_app;

ALTER TABLE "voice_profiles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "voice_profiles_workspace_isolation" ON "voice_profiles"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "voice_consent_records" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "voice_consent_records_workspace_isolation" ON "voice_consent_records"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "pronunciation_rules" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pronunciation_rules_workspace_isolation" ON "pronunciation_rules"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "audio_generation_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audio_generation_jobs_workspace_isolation" ON "audio_generation_jobs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "audio_usage_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audio_usage_logs_workspace_isolation" ON "audio_usage_logs"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
