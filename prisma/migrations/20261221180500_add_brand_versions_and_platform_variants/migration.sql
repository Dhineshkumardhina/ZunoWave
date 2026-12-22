-- CreateTable
CREATE TABLE "brand_profile_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "brand_name" VARCHAR(160) NOT NULL,
    "brand_description" TEXT NOT NULL DEFAULT '',
    "target_audience" VARCHAR(300) NOT NULL DEFAULT '',
    "brand_voice" VARCHAR(300) NOT NULL DEFAULT '',
    "tone_guidelines" TEXT NOT NULL DEFAULT '',
    "approved_terminology" JSONB NOT NULL DEFAULT '[]',
    "prohibited_terminology" JSONB NOT NULL DEFAULT '[]',
    "brand_colors_json" JSONB NOT NULL DEFAULT '[]',
    "typography_json" JSONB NOT NULL DEFAULT '{}',
    "logo_asset_ids_json" JSONB NOT NULL DEFAULT '[]',
    "visual_style" VARCHAR(300) NOT NULL DEFAULT '',
    "product_info_json" JSONB NOT NULL DEFAULT '{}',
    "pronunciation_glossary" JSONB NOT NULL DEFAULT '[]',
    "language_prefs_json" JSONB NOT NULL DEFAULT '[]',
    "approved_ctas_json" JSONB NOT NULL DEFAULT '[]',
    "content_restrictions" TEXT NOT NULL DEFAULT '',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brand_profile_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_variants" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "source_asset_id" UUID,
    "language_variant_id" UUID,
    "thumbnail_asset_id" UUID,
    "created_by_id" UUID NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "platform_spec_version" VARCHAR(32) NOT NULL DEFAULT '2026-12',
    "aspect_ratio" VARCHAR(16) NOT NULL DEFAULT '16:9',
    "duration_sec" DOUBLE PRECISION NOT NULL DEFAULT 30,
    "localized_script" TEXT NOT NULL DEFAULT '',
    "title" VARCHAR(200) NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "captions_text" TEXT NOT NULL DEFAULT '',
    "hashtags_json" JSONB NOT NULL DEFAULT '[]',
    "keywords_json" JSONB NOT NULL DEFAULT '[]',
    "opening_hook" VARCHAR(300) NOT NULL DEFAULT '',
    "call_to_action" VARCHAR(300) NOT NULL DEFAULT '',
    "thumbnail_concept" VARCHAR(400) NOT NULL DEFAULT '',
    "accessibility_text" VARCHAR(500) NOT NULL DEFAULT '',
    "compliance_report_json" JSONB NOT NULL DEFAULT '{}',
    "quality_report_json" JSONB NOT NULL DEFAULT '{}',
    "approval_status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "approved_by_id" UUID,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_variants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_profile_versions_workspace_id_is_active_idx" ON "brand_profile_versions"("workspace_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "brand_profile_versions_workspace_id_version_key" ON "brand_profile_versions"("workspace_id", "version");

-- CreateIndex
CREATE INDEX "platform_variants_workspace_id_project_id_platform_idx" ON "platform_variants"("workspace_id", "project_id", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "platform_variants_workspace_id_project_id_platform_language_key" ON "platform_variants"("workspace_id", "project_id", "platform", "language_variant_id");

-- AddForeignKey
ALTER TABLE "brand_profile_versions" ADD CONSTRAINT "brand_profile_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_variants" ADD CONSTRAINT "platform_variants_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "brand_profile_versions",
  "platform_variants"
TO zunowave_app;

ALTER TABLE "brand_profile_versions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "brand_profile_versions_workspace_isolation" ON "brand_profile_versions"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "platform_variants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "platform_variants_workspace_isolation" ON "platform_variants"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
