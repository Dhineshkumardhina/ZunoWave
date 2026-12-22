# Changelog

## [1.0.0-rc.1] — 2026-12-22 (Engineering Baseline)
### Added
- Centralized server-side entitlement enforcement (`TD-10B-01`) across AI Intelligence, Multi-Agent Orchestration, AI Video Generation, Voice Synthesis, Transcription, Multilingual Dubbing, and Media Queue (`src/server/billing/entitlementService.ts`, `src/server/media/mediaQueue.ts`).
- Fail-closed disaster recovery mode (`ZUNOWAVE_RECOVERY_MODE=true`) across Billing webhooks, AI generation, Publishing, and Analytics routes with admin reconciliation gate (`POST /api/v1/admin/recovery-mode`).
- Globally unique worker instance heartbeats (`src/server/workers/workerHeartbeat.ts`) and 5-minute sliding-window operational alerts with automatic `RESOLVED` recovery (`src/server/observability/metrics.ts`).
- Production Content-Security-Policy via Helmet (`server.ts`) and authenticated DPDP personal data export (`GET /api/v1/auth/export` in `src/server/auth/routes.ts`).
- Release capability policy (`src/server/config/releasePolicy.ts`) and Platform Admin `/api/v1/admin/provider-readiness` endpoint.
- Portable in-repo documentation (`docs/ZunoWave_Local_Startup_Guide.md`, `docs/ZunoWave_Owner_Activation_Guide.md`, `docs/ZunoWave_Release_Capability_Matrix.md`, `docs/ZunoWave_Technical_Debt_Register.md`).

### Fixed
- Updated `infra/terraform/data_and_storage.tf` to DigitalOcean Managed Valkey (`engine = "valkey"`, `version = "8"`), added `zunowave-backup-<env>` R2 bucket, and removed unsupported Cloudflare `v4` `cloudflare_r2_bucket_lifecycle` resource (`terraform validate` passes).
- Fixed `docker/Dockerfile.frontend` (`npm ci --ignore-scripts`) so frontend-only builds skip Prisma `postinstall`.
- Fixed `checkRuntimeConnectivity()` in `src/server/config/env.ts` so `/api/ready` cleanly returns `200`/`503` without throwing `500` on partial env checks.
