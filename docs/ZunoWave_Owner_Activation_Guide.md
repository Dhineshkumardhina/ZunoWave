# ZunoWave — Owner Activation Guide

This guide outlines the exact owner actions required to move ZunoWave from **local verified execution** to **private cloud staging**, **invite-only beta**, and **commercial launch**.

## 1. Mandatory vs. Optional Requirements
- **Mandatory for Private Staging:** DigitalOcean account (`blr1`), Cloudflare account (DNS + R2 + Pages), `BETTER_AUTH_SECRET` / `MEDIA_SIGNING_SECRET` / `SOCIAL_TOKEN_ENCRYPTION_KEY`, and **at least one funded `GEMINI_API_KEY`**.
- **Optional / Phased Integrations:** Runway, Vertex AI Veo, ElevenLabs, Google Cloud TTS/STT, Social OAuth apps (YouTube, Meta, TikTok, LinkedIn, X), and Razorpay/Paddle.

## 2. Step-by-Step Activation
1. **Google Gemini (Mandatory for Live AI):** Obtain `GEMINI_API_KEY` from Google AI Studio, set budget caps, and inject via runtime secrets.
2. **Video & Speech Providers (Optional):** Configure `RUNWAY_API_KEY` / `RUNWAY_WEBHOOK_SECRET`, `GOOGLE_CLOUD_PROJECT` / `VERTEX_AI_LOCATION`, `ELEVENLABS_API_KEY`, or `GOOGLE_CLOUD_TTS_KEY` / `GOOGLE_CLOUD_STT_KEY`.
3. **DigitalOcean (`blr1`) & Cloudflare:** Supply `TF_VAR_do_token` and `TF_VAR_cloudflare_api_token`, configure R2 Terraform state backend, run `terraform plan` / `terraform apply` inside `infra/terraform/`, and configure R2 Lifecycle & Bucket Locks in the Cloudflare Dashboard.
4. **Social OAuth & Payments:** Register developer apps (YouTube, Meta, TikTok, LinkedIn, X) for App Review; complete Razorpay KYC and Paddle Merchant-of-Record onboarding.

## 3. Estimated Infrastructure Costs (Modeled from Verified Pricing)
- **Staging:** ~\$55/mo | **Initial Production (0–100 users):** ~\$172–\$192/mo | **Growth (1,000 users):** ~\$559–\$619/mo (third-party AI/video/TTS usage is metered separately via workspace credits).

## 4. Remaining Owner Actions Before Commercial Launch
1. Provision staging (`BLK-11C-01`) and execute isolated PostgreSQL/R2 restore drill (`BLK-11E-01`).
2. Supply and verify live AI/media keys (`BLK-3A-01`, `BLK-5B-01`, `BLK-6B-01`, `TD-5B-02`).
3. Complete Razorpay/Paddle KYC, CA/tax & legal review, DPDP self-service account deletion (`SEC-12D-03`), and manual WCAG 2.2 AA & beta cohort sign-off (`BLK-12E-01`).
