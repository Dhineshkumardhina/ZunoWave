# ZunoWave — Create Beyond Limits

ZunoWave is a multi-tenant AI content production SaaS platform supporting **Personal**, **Business**, and **Agency** workspaces with React 19, TypeScript, Tailwind CSS v4, Express, PostgreSQL 16 (Row-Level Security), Prisma, Redis 7 / BullMQ, FFmpeg/FFprobe, and Terraform + Docker infrastructure.

> [!IMPORTANT]
> **Engineering & Launch Status:** Local engineering verification (`typecheck`, `lint`, unit/DB integration suites, Playwright E2E, Docker images, and Terraform validation) does **not** constitute commercial launch approval. Live external AI, social publishing, analytics, and payment processing remain **disabled by default** until owner provisioning, live credentials, merchant KYC, and legal/CA reviews are completed.

## Documentation Index
- [Local Startup Guide](docs/ZunoWave_Local_Startup_Guide.md)
- [Owner Activation Guide](docs/ZunoWave_Owner_Activation_Guide.md)
- [Release Capability Matrix](docs/ZunoWave_Release_Capability_Matrix.md)
- [Technical Debt & Launch Blocker Register](docs/ZunoWave_Technical_Debt_Register.md)
- [Changelog](CHANGELOG.md)
- [API Reference](docs/API_REFERENCE.md)

## Quick Local Start
1. Copy `.env.example` to `.env` (never commit `.env`).
2. Start PostgreSQL 16 & Redis 7:
   ```bash
   docker compose up -d
   ```
3. Apply migrations and seed local dev data:
   ```bash
   npx prisma migrate deploy
   npm run db:seed
   ```
4. Start the application:
   ```bash
   npm run dev
   ```
