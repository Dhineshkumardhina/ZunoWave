-- Phase 9A/9B: Analytics, Normalized Snapshots, Intelligence & Experimentation Models

CREATE TABLE IF NOT EXISTS "analytics_providers" (
  "id" UUID NOT NULL,
  "platform" VARCHAR(32) NOT NULL,
  "display_name" VARCHAR(80) NOT NULL,
  "supports_demographics" BOOLEAN NOT NULL DEFAULT false,
  "supports_retention_curve" BOOLEAN NOT NULL DEFAULT false,
  "supports_time_series" BOOLEAN NOT NULL DEFAULT true,
  "max_backfill_days" INTEGER NOT NULL DEFAULT 90,
  "typical_latency_hours" INTEGER NOT NULL DEFAULT 48,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_providers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "analytics_providers_platform_key" ON "analytics_providers"("platform");

CREATE TABLE IF NOT EXISTS "analytics_metric_definitions" (
  "id" UUID NOT NULL,
  "provider_id" UUID NOT NULL REFERENCES "analytics_providers"("id") ON DELETE CASCADE,
  "normalized_key" VARCHAR(64) NOT NULL,
  "raw_platform_metric" VARCHAR(80) NOT NULL,
  "unit" VARCHAR(24) NOT NULL,
  "comparable_across_platforms" BOOLEAN NOT NULL DEFAULT false,
  "definition_note" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_metric_definitions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "analytics_metric_definitions_provider_norm_raw_key"
  ON "analytics_metric_definitions"("provider_id", "normalized_key", "raw_platform_metric");

CREATE TABLE IF NOT EXISTS "analytics_connections" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "social_account_connection_id" UUID NOT NULL,
  "provider_id" UUID NOT NULL REFERENCES "analytics_providers"("id") ON DELETE CASCADE,
  "granted_analytics_scopes" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "status" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  "last_synced_at" TIMESTAMP(3),
  "next_sync_at" TIMESTAMP(3),
  "backfill_completed_until" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_connections_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "analytics_connections_social_account_connection_id_key" ON "analytics_connections"("social_account_connection_id");
CREATE INDEX IF NOT EXISTS "analytics_connections_ws_status_idx" ON "analytics_connections"("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "analytics_sync_jobs" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "analytics_connection_id" UUID NOT NULL REFERENCES "analytics_connections"("id") ON DELETE CASCADE,
  "sync_type" VARCHAR(24) NOT NULL,
  "window_start" TIMESTAMP(3) NOT NULL,
  "window_end" TIMESTAMP(3) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'QUEUED',
  "records_upserted" INTEGER NOT NULL DEFAULT 0,
  "cursor_state_json" JSONB,
  "bullmq_job_id" VARCHAR(128),
  "lock_owner" VARCHAR(80),
  "lock_expires_at" TIMESTAMP(3),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "error_code" VARCHAR(64),
  "error_message" TEXT,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_sync_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "analytics_sync_jobs_ws_conn_status_idx" ON "analytics_sync_jobs"("workspace_id", "analytics_connection_id", "status");

CREATE TABLE IF NOT EXISTS "content_metric_snapshots" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "published_content_id" UUID,
  "platform" VARCHAR(32) NOT NULL,
  "external_account_id" VARCHAR(160) NOT NULL,
  "external_content_id" VARCHAR(160) NOT NULL,
  "metric_date" TIMESTAMP(3) NOT NULL,
  "granularity" VARCHAR(16) NOT NULL DEFAULT 'DAY',
  "views" BIGINT,
  "impressions" BIGINT,
  "reach" BIGINT,
  "likes" BIGINT,
  "comments" BIGINT,
  "shares" BIGINT,
  "saves" BIGINT,
  "clicks" BIGINT,
  "watch_time_sec" BIGINT,
  "avg_view_duration_sec" DOUBLE PRECISION,
  "completion_rate_pct" DOUBLE PRECISION,
  "engagement_rate_pct" DOUBLE PRECISION,
  "conversions" BIGINT,
  "metric_statuses_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "raw_metrics_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "provenance_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "freshness_status" VARCHAR(24) NOT NULL DEFAULT 'FRESH',
  "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'LIVE',
  "source_api_version" VARCHAR(32) NOT NULL DEFAULT 'v1',
  "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "platform_data_as_of" TIMESTAMP(3),
  CONSTRAINT "content_metric_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "content_metric_snapshots_uniq_idx"
  ON "content_metric_snapshots"("workspace_id", "platform", "external_content_id", "metric_date", "granularity");
CREATE INDEX IF NOT EXISTS "content_metric_snapshots_ws_plat_date_idx"
  ON "content_metric_snapshots"("workspace_id", "platform", "metric_date");

CREATE TABLE IF NOT EXISTS "account_metric_snapshots" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "analytics_connection_id" UUID NOT NULL REFERENCES "analytics_connections"("id") ON DELETE CASCADE,
  "metric_date" TIMESTAMP(3) NOT NULL,
  "followers_total" BIGINT,
  "follower_delta" BIGINT,
  "subscribers_total" BIGINT,
  "subscriber_delta" BIGINT,
  "profile_views" BIGINT,
  "raw_metrics_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "freshness_status" VARCHAR(24) NOT NULL DEFAULT 'FRESH',
  "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'LIVE',
  "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "account_metric_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "account_metric_snapshots_conn_date_key" ON "account_metric_snapshots"("analytics_connection_id", "metric_date");
CREATE INDEX IF NOT EXISTS "account_metric_snapshots_ws_date_idx" ON "account_metric_snapshots"("workspace_id", "metric_date");

CREATE TABLE IF NOT EXISTS "audience_demographic_snapshots" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "analytics_connection_id" UUID NOT NULL REFERENCES "analytics_connections"("id") ON DELETE CASCADE,
  "metric_date" TIMESTAMP(3) NOT NULL,
  "dimension_type" VARCHAR(32) NOT NULL,
  "buckets_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "min_follower_threshold_met" BOOLEAN NOT NULL DEFAULT true,
  "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'LIVE',
  "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audience_demographic_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "audience_demographic_snapshots_conn_date_dim_key"
  ON "audience_demographic_snapshots"("analytics_connection_id", "metric_date", "dimension_type");

CREATE TABLE IF NOT EXISTS "audience_activity_snapshots" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "analytics_connection_id" UUID NOT NULL REFERENCES "analytics_connections"("id") ON DELETE CASCADE,
  "day_of_week" INTEGER NOT NULL,
  "hour_utc" INTEGER NOT NULL,
  "active_audience_count" INTEGER,
  "avg_engagement_score" DOUBLE PRECISION,
  "sample_size" INTEGER NOT NULL DEFAULT 0,
  "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audience_activity_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "audience_activity_snapshots_conn_dow_hr_key"
  ON "audience_activity_snapshots"("analytics_connection_id", "day_of_week", "hour_utc");

CREATE TABLE IF NOT EXISTS "video_retention_snapshots" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "published_content_id" UUID,
  "platform" VARCHAR(32) NOT NULL,
  "external_content_id" VARCHAR(160) NOT NULL,
  "elapsed_ratio_buckets_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "relative_retention_json" JSONB,
  "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "video_retention_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "video_retention_snapshots_ws_plat_content_key"
  ON "video_retention_snapshots"("workspace_id", "platform", "external_content_id");

CREATE TABLE IF NOT EXISTS "campaign_performances" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "campaign_id" UUID NOT NULL,
  "window_start" TIMESTAMP(3) NOT NULL,
  "window_end" TIMESTAMP(3) NOT NULL,
  "total_views" BIGINT,
  "total_engagements" BIGINT,
  "total_watch_time_sec" BIGINT,
  "per_platform_breakdown_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "campaign_performances_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "campaign_performances_ws_camp_idx" ON "campaign_performances"("workspace_id", "campaign_id");

CREATE TABLE IF NOT EXISTS "content_performance_reports" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "project_id" UUID,
  "report_period" VARCHAR(16) NOT NULL,
  "observed_summary_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "statistical_insights_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "language_comparison_json" JSONB,
  "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "content_performance_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "content_performance_reports_ws_proj_idx" ON "content_performance_reports"("workspace_id", "project_id", "generated_at");

CREATE TABLE IF NOT EXISTS "analytics_recommendations" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "project_id" UUID,
  "category" VARCHAR(32) NOT NULL,
  "source_type" VARCHAR(32) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "rationale" TEXT NOT NULL,
  "supporting_evidence_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  "status" VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  "reviewed_by_id" UUID,
  "reviewed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_recommendations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "analytics_recommendations_ws_status_idx" ON "analytics_recommendations"("workspace_id", "status", "created_at");

CREATE TABLE IF NOT EXISTS "experiments" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "project_id" UUID,
  "name" VARCHAR(160) NOT NULL,
  "hypothesis" TEXT NOT NULL,
  "variable_type" VARCHAR(32) NOT NULL,
  "variants_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "primary_metric" VARCHAR(48) NOT NULL,
  "min_sample_size" INTEGER NOT NULL DEFAULT 100,
  "status" VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
  "started_at" TIMESTAMP(3),
  "ended_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "experiments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "experiments_ws_status_idx" ON "experiments"("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "experiment_results" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "experiment_id" UUID NOT NULL REFERENCES "experiments"("id") ON DELETE CASCADE,
  "winning_variant_key" VARCHAR(64),
  "p_value" DOUBLE PRECISION,
  "confidence_pct" DOUBLE PRECISION,
  "is_statistically_significant" BOOLEAN NOT NULL DEFAULT false,
  "variant_metrics_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "conclusion_note" TEXT NOT NULL,
  "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "experiment_results_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "experiment_results_ws_exp_idx" ON "experiment_results"("workspace_id", "experiment_id");

-- Grant privileges to zunowave_app and enable tenant RLS on all tenant-scoped analytics tables
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "analytics_providers",
  "analytics_metric_definitions",
  "analytics_connections",
  "analytics_sync_jobs",
  "content_metric_snapshots",
  "account_metric_snapshots",
  "audience_demographic_snapshots",
  "audience_activity_snapshots",
  "video_retention_snapshots",
  "campaign_performances",
  "content_performance_reports",
  "analytics_recommendations",
  "experiments",
  "experiment_results"
TO zunowave_app;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'analytics_connections',
    'analytics_sync_jobs',
    'content_metric_snapshots',
    'account_metric_snapshots',
    'audience_demographic_snapshots',
    'audience_activity_snapshots',
    'video_retention_snapshots',
    'campaign_performances',
    'content_performance_reports',
    'analytics_recommendations',
    'experiments',
    'experiment_results'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
