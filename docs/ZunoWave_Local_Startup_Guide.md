# ZunoWave — Local Startup & Operations Guide

## 1. Prerequisites
- Node.js `>= 22.18.0`, npm, and Docker Desktop (Linux engine running).
- Copy `.env.example` to `.env` (never commit `.env`).

## 2. Required Environment Variables (No Secret Values)
- `DATABASE_URL` (`postgresql://zunowave:zunowave_local_dev_pw@localhost:5439/zunowave_dev?schema=public`)
- `REDIS_URL` (`redis://localhost:6389`)
- `BETTER_AUTH_SECRET`, `MEDIA_SIGNING_SECRET`, `SOCIAL_TOKEN_ENCRYPTION_KEY` (each >=32 random chars in production mode)
- `APP_URL` (`http://localhost:3000` for dev, `http://localhost:8080` for containerized Nginx)

## 3. Startup Commands
1. **Start PostgreSQL 16 & Redis 7:**
   ```powershell
   docker compose up -d
   ```
2. **Apply Migrations & Seed Development Data:**
   ```powershell
   npx prisma migrate deploy
   npm run db:seed
   ```
3. **Run Application (Development Mode):**
   ```powershell
   npm run dev
   ```
4. **Run Production-Like Local Build (API + Worker):**
   ```powershell
   npm run build
   npm start
   # In a second terminal:
   npm run start:worker
   ```
5. **Full Containerized Stack (API + Worker + Frontend + MinIO):**
   ```powershell
   .\scripts\ops\stack.ps1 -Action up -FullApp
   ```

## 4. Local URLs & Health Checks
- **App UI:** `http://localhost:3000` (or `http://localhost:8080` via Docker Frontend)
- **Liveness:** `GET http://localhost:3000/api/health` -> `200 {"ok":true,"status":"alive"}`
- **Readiness:** `GET http://localhost:3000/api/ready` -> `200` (verifies PostgreSQL, Redis, Storage)
- **Shutdown:** `docker compose down` (preserves volumes)
