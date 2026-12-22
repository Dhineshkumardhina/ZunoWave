# ZunoWave Database Migrations & Rollback Guide

This guide covers local PostgreSQL setup, Prisma migrations, development seeding, and safe production rollback procedures.

## 1. Local Development Setup

1. Start PostgreSQL 16 via Docker Compose:
   ```bash
   docker compose up -d postgres --wait
   ```
2. Copy `.env.example` to `.env` (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Apply migrations and generate Prisma Client:
   ```bash
   npm run db:migrate:deploy
   npm run db:generate
   ```
4. Seed synthetic development data (safe & idempotent; blocked when `NODE_ENV=production`):
   ```bash
   npm run db:seed
   ```

## 2. Creating New Migrations (Development)

1. Edit `prisma/schema.prisma`.
2. Create a version-controlled migration:
   ```bash
   npx prisma migrate dev --name <descriptive_migration_name>
   ```
   If adding custom PostgreSQL constraints or RLS policies, pass `--create-only`, append the SQL to the generated `migration.sql`, and then run `npx prisma migrate dev`.
3. Verify migration state:
   ```bash
   npm run db:status
   ```
4. Run database integration tests:
   ```bash
   npm run test:db
   ```

## 3. Production Deployment Procedure

1. Take a pre-migration snapshot / logical backup:
   ```bash
   pg_dump "$DATABASE_URL" --format=custom --file="backup_$(date +%Y%m%d_%H%M%S).dump"
   ```
2. Deploy pending migrations (never run `prisma migrate dev` in production):
   ```bash
   npm run db:migrate:deploy
   ```
3. Verify `/api/health` reports `"database": { "status": "up" }`.

## 4. Rollback Procedures

Prisma migrations are forward-only by design. Follow the appropriate rollback path:

### Case A — Failed Migration During Deployment
1. Inspect `_prisma_migrations` and `npm run db:status`.
2. Fix the failing SQL or roll back the partial DDL transaction manually, then mark it rolled back:
   ```bash
   npx prisma migrate resolve --rolled-back "<migration_folder_name>"
   ```
3. Deploy the corrected migration with `npm run db:migrate:deploy`.

### Case B — Reverting a Completed Migration (Expand-and-Contract)
1. **Preferred (Zero Data Loss):** Create a new forward compensating migration (`npx prisma migrate dev --name revert_<feature>`) that reverses the schema change safely.
2. **Disaster Recovery (Destructive Change):** Restore the pre-migration `pg_dump` snapshot into a clean database or point-in-time recovery (PITR) branch, then redeploy the prior application revision.

## 5. Security & Tenant Isolation Notes

- Migrations run as the database owner (`zunowave`); runtime tenant-scoped queries MUST use `withTenantDb(workspaceId, fn)` in `src/server/db/prisma.ts`, which switches to the restricted non-superuser role `zunowave_app` (`NOBYPASSRLS`) and sets `app.current_workspace_id` transaction-locally.
- Never commit `.env` or production connection strings.
