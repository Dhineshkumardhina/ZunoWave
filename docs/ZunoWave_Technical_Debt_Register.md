# ZunoWave — Consolidated Technical Debt & Launch Blocker Register

> [!IMPORTANT]
> Local engineering verification does **not** constitute commercial launch approval. All unresolved external credentials, infrastructure provisioning, merchant/tax/legal reviews, and human QA blockers remain explicitly open below.

## Classification Key
- `RESOLVED_VERIFIED` | `PARTIALLY_RESOLVED` | `OPEN_INTERNAL` | `OPEN_DEFERRED` | `BLOCKED_CREDENTIALS` | `BLOCKED_OWNER_APPROVAL` | `BLOCKED_EXTERNAL_APPROVAL` | `BLOCKED_BETA_PARTICIPANTS` | `NOT_TESTED`

| ID | Phase | Description | Severity | Classification | Launch Impact |
|---|---|---|---|---|---|
| **TD-10B-01** | 10B / 12A | Centralized `assertWorkspaceEntitlement` & `requireFeatureEntitlement` wired across all paid routes & media queue. | **CRITICAL** | **RESOLVED_VERIFIED** | Plan/quota bypass closed. |
| **TD-11E1-01** | 11E.1 / 12A | `assertNotInRecoveryMode` & `requireRecoveryGuard` wired across Billing webhooks, AI, Publishing, and Analytics. | **HIGH** | **RESOLVED_VERIFIED** | Fail-closed recovery isolation verified. |
| **TD-11C-01** | 11F / 12A | Updated `infra/terraform/data_and_storage.tf` to DO Managed Valkey (`v8`), added `zunowave-backup-<env>` R2 bucket, and verified `terraform validate`. | **HIGH** | **RESOLVED_VERIFIED** | Ready for owner-authorized `terraform apply`. |
| **SEC-12D-04** | 12D | Strict production `helmet` Content-Security-Policy enabled in `server.ts`. | **MEDIUM** | **RESOLVED_VERIFIED** | Tighten `'unsafe-inline'` style policy before public launch. |
| **SEC-12D-03** | 12D | Added `GET /api/v1/auth/export` for DPDP data export; **self-service full account deletion workflow remains open**. | **MEDIUM** | **PARTIALLY_RESOLVED** | Required before external beta under DPDP Act 2023. |
| **SEC-12D-01** | 12D | `npm audit --omit=dev` reports 4 high advisories from `prisma@6.19.3` `@prisma/config` (`deepmerge-ts`, `effect`); requires breaking Prisma 6→7 upgrade. | **HIGH** | **OPEN_DEFERRED** | Low runtime exploitability; schedule Prisma 7 upgrade. |
| **BLK-3A-01** | 3A | Live Gemini API execution (`@google/genai`) unverified against funded key. | **CRITICAL** | **BLOCKED_CREDENTIALS** | Blocks live AI workflows. |
| **TD-4C-01** | 4C / 11D | Cloud 4K FFmpeg scalability (4s 4K local render took `38.73s` on `-threads 2`). | **HIGH** | **OPEN_INTERNAL** | Restricts 4K exports until cloud benchmarked. |
| **BLK-5B-01** | 5B | Live Runway & Vertex Veo video generation unverified. | **CRITICAL** | **BLOCKED_CREDENTIALS** | Blocks paid AI video generation. |
| **TD-5B-02** | 5B / 10C | Automated provider invoice reconciliation against `CreditLedgerEntry`. | **HIGH** | **BLOCKED_CREDENTIALS** | Financial leakage risk. |
| **TD-5B-03** | 5B / 8C | External provider media pull via presigned R2 URLs in live cloud staging. | **MEDIUM** | **BLOCKED_OWNER_APPROVAL** | Blocks external media callbacks. |
| **BLK-6B-01** | 6B | Live ElevenLabs / Google Cloud TTS/STT & voice cloning consent flows. | **CRITICAL** | **BLOCKED_CREDENTIALS** | Blocks live AI voice/dubbing. |
| **TD-6C-01** | 6C | Speech recognition WER/CER benchmark & bundled Whisper weights. | **HIGH** | **OPEN_INTERNAL** | Risks subtitle quality. |
| **TD-6C-02** | 6C | Acoustic speaker diarization accuracy on overlapping dialogue. | **MEDIUM** | **OPEN_INTERNAL** | Degrades multi-speaker workflows. |
| **TD-6D-01** | 6D | Native-language QA certification (Tamil, Hindi, Telugu, Malayalam, Kannada). | **HIGH** | **BLOCKED_EXTERNAL_APPROVAL** | Blocks Indian-language dubbing claims. |
| **TD-6D-03** | 6D / 7F | Acoustic A/V sync calibration across live dubbed 4K/24/30/60fps renders. | **HIGH** | **OPEN_INTERNAL** | Lip-sync drift risk. |
| **TD-7C-01** | 7C | Live external fact verification grounding/search APIs. | **MEDIUM** | **BLOCKED_CREDENTIALS** | Fact-checking returns `NOT_EVALUATED`. |
| **BLK-8B-01** | 8B | Social OAuth credentials & platform app reviews (YouTube, Meta, TikTok, LinkedIn, X). | **CRITICAL** | **BLOCKED_EXTERNAL_APPROVAL** | Blocks live social connections. |
| **BLK-8C-01** | 8C / 9B | Live social publishing & analytics collection against live APIs. | **CRITICAL** | **BLOCKED_EXTERNAL_APPROVAL** | Blocks live publishing & analytics. |
| **BLK-10B-01** | 10B / 12A | Razorpay / Paddle live credentials, merchant onboarding, KYC, payment approval, and Tax & CA review. | **CRITICAL** | **BLOCKED_EXTERNAL_APPROVAL** | Blocks live customer billing & commercial launch. |
| **BLK-11C-01** | 11C | Cloud infrastructure provisioning (`terraform apply`), WAF/TLS edge, and Secret Manager (`SEC-12D-02`). | **CRITICAL** | **BLOCKED_OWNER_APPROVAL** | Blocks cloud staging & prod. |
| **BLK-11E-01** | 11E / 11F | Live isolated PostgreSQL/R2 DR restore drill (`RPO`/`RTO`), OTLP span export, & Prometheus scraping. | **HIGH** | **NOT_TESTED** | Blocks DR readiness certification. |
| **BLK-12E-01** | 12E | Private beta cohort onboarding, human usability testing, legal policy review, and manual WCAG 2.2 AA review. | **HIGH** | **BLOCKED_BETA_PARTICIPANTS** | Blocks beta exit & commercial launch. |
