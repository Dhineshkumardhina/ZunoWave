-- CreateTable
CREATE TABLE "content_evaluations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID,
    "script_version_id" UUID,
    "transcript_id" UUID,
    "created_by_id" UUID NOT NULL,
    "content_snapshot_hash" VARCHAR(128) NOT NULL,
    "evaluation_mode" VARCHAR(32) NOT NULL DEFAULT 'deterministic-fallback',
    "external_verify_status" VARCHAR(32) NOT NULL DEFAULT 'BLOCKED',
    "editorial_dimensions_json" JSONB NOT NULL DEFAULT '{}',
    "safety_flags_json" JSONB NOT NULL DEFAULT '[]',
    "heuristic_engagement_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "legal_cert_provided" BOOLEAN NOT NULL DEFAULT false,
    "approval_status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "approved_by_id" UUID,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "factual_claims" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "evaluation_id" UUID NOT NULL,
    "original_claim" TEXT NOT NULL,
    "location_ref" VARCHAR(120) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'NOT_EVALUATED',
    "evidence" TEXT,
    "source_url" VARCHAR(512),
    "source_published_at" VARCHAR(64),
    "retrieved_at" TIMESTAMP(3),
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "factual_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "optimization_recommendations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "evaluation_id" UUID NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "target_ref" VARCHAR(120) NOT NULL,
    "original_text" TEXT NOT NULL,
    "suggested_text" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PROPOSED',
    "applied_by_id" UUID,
    "applied_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "optimization_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "content_evaluations_workspace_id_project_id_created_at_idx" ON "content_evaluations"("workspace_id", "project_id", "created_at");

-- CreateIndex
CREATE INDEX "content_evaluations_workspace_id_approval_status_idx" ON "content_evaluations"("workspace_id", "approval_status");

-- CreateIndex
CREATE INDEX "factual_claims_workspace_id_evaluation_id_status_idx" ON "factual_claims"("workspace_id", "evaluation_id", "status");

-- CreateIndex
CREATE INDEX "optimization_recommendations_workspace_id_evaluation_id_sta_idx" ON "optimization_recommendations"("workspace_id", "evaluation_id", "status");

-- AddForeignKey
ALTER TABLE "content_evaluations" ADD CONSTRAINT "content_evaluations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factual_claims" ADD CONSTRAINT "factual_claims_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factual_claims" ADD CONSTRAINT "factual_claims_evaluation_id_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "content_evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optimization_recommendations" ADD CONSTRAINT "optimization_recommendations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optimization_recommendations" ADD CONSTRAINT "optimization_recommendations_evaluation_id_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "content_evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "content_evaluations",
  "factual_claims",
  "optimization_recommendations"
TO zunowave_app;

ALTER TABLE "content_evaluations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "content_evaluations_workspace_isolation" ON "content_evaluations"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "factual_claims" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "factual_claims_workspace_isolation" ON "factual_claims"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);

ALTER TABLE "optimization_recommendations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "optimization_recommendations_workspace_isolation" ON "optimization_recommendations"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
