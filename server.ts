import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { toNodeHandler } from 'better-auth/node';
import { prisma } from './src/server/db/prisma.ts';
import { auth } from './src/server/auth/auth.ts';
import {
  type AuthRateLimitOptions,
  createAuthRateLimiter,
  requireAuth,
} from './src/server/auth/middleware.ts';
import { createAuthApiRouter } from './src/server/auth/routes.ts';
import { createWorkspacesRouter } from './src/server/workspaces/routes.ts';
import {
  type DomainRoutesOptions,
  createWorkspaceDomainRouter,
} from './src/server/api/domainRoutes.ts';
import { createIntelligenceRouter } from './src/server/api/intelligenceRoutes.ts';
import { createOrchestrationRouter } from './src/server/api/orchestrationRoutes.ts';
import { createMemoryRouter } from './src/server/api/memoryRoutes.ts';
import {
  createSignedMediaDownloadHandler,
  createWorkspaceMediaRouter,
} from './src/server/api/mediaRoutes.ts';
import { createVideoRenderRouter } from './src/server/api/videoRenderRoutes.ts';
import { createAudioSubtitleRouter } from './src/server/api/audioSubtitleRoutes.ts';
import { createAudioGenerationRouter } from './src/server/api/audioGenerationRoutes.ts';
import { createSpeechIntelligenceRouter } from './src/server/api/speechIntelligenceRoutes.ts';
import { createMultilingualRouter } from './src/server/api/multilingualRoutes.ts';
import { createQualityRouter } from './src/server/api/qualityRoutes.ts';
import { createContentQualityRouter } from './src/server/api/contentQualityRoutes.ts';
import { createPlatformBrandRouter } from './src/server/api/platformBrandRoutes.ts';
import { createSocialAccountsRouter } from './src/server/api/socialAccountsRoutes.ts';
import { createPublishingRouter } from './src/server/api/publishingRoutes.ts';
import { createAnalyticsRouter } from './src/server/api/analyticsRoutes.ts';
import { createBillingRouter, createPaymentWebhookHandler } from './src/server/api/billingRoutes.ts';
import { createPlatformAdminRouter } from './src/server/api/platformAdminRoutes.ts';
import {
  createVideoGenerationRouter,
  createVideoGenerationWebhookHandler,
} from './src/server/api/videoGenerationRoutes.ts';
import { defaultAiProvider } from './src/server/ai/providers/geminiProvider.ts';
import { requestContextMiddleware } from './src/server/http/requestContext.ts';
import { asyncHandler, errorHandler } from './src/server/http/errors.ts';
import {
  type ApiRateLimitOptions,
  closeAllRateLimitStores,
  createGeneralApiRateLimiter,
} from './src/server/http/rateLimit.ts';
import { checkRuntimeConnectivity, validateServerEnv } from './src/server/config/env.ts';
import { renderPrometheusMetrics } from './src/server/observability/metrics.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveFrontendDistDir(): string {
  const direct = path.resolve(__dirname, 'dist');
  if (fs.existsSync(direct)) return direct;
  return path.resolve(__dirname, '..', 'dist');
}

export interface CreateAppOptions {
  enableFrontend?: boolean;
  authRateLimit?: AuthRateLimitOptions;
  apiRateLimit?: ApiRateLimitOptions;
  domainRoutes?: DomainRoutesOptions;
}

export async function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const enableFrontend = options.enableFrontend ?? true;
  const aiProvider = options.domainRoutes?.aiProvider ?? defaultAiProvider;

  app.set('trust proxy', 1);
  app.use(requestContextMiddleware);

  // Enforce HTTPS when behind TLS-terminating LB/Cloudflare in production
  if (process.env.NODE_ENV === 'production' && process.env.ENFORCE_HTTPS === 'true') {
    app.use((req: Request, res: Response, next) => {
      if (req.path === '/api/health' || req.path === '/api/ready') {
        next();
        return;
      }
      if (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
        res.status(403).json({ error: 'HTTPS is required.', code: 'HTTPS_REQUIRED' });
        return;
      }
      next();
    });
  }

  // Restricted CORS policy (never wildcard with credentials)
  const allowedOrigins = new Set(
    (process.env.CORS_ALLOWED_ORIGINS || process.env.APP_URL || 'http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  app.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!allowedOrigins.has(origin)) {
        res.status(403).json({ error: 'Origin not allowed by CORS policy.', code: 'CORS_FORBIDDEN' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Request-Id');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'blob:'],
                mediaSrc: ["'self'", 'blob:'],
                connectSrc: ["'self'"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
              },
            }
          : false,
      crossOriginEmbedderPolicy: false,
      hsts:
        process.env.NODE_ENV === 'production'
          ? { maxAge: 31536000, includeSubDomains: true }
          : false,
    })
  );

  // Better Auth MUST be mounted BEFORE express.json() so it reads the raw request stream.
  const authRateLimiter = createAuthRateLimiter(options.authRateLimit);
  app.all('/api/auth/*', authRateLimiter, toNodeHandler(auth));

  // Raw-body payment webhooks MUST be mounted BEFORE express.json() for HMAC signature verification.
  app.post(
    '/api/v1/webhooks/payments/:provider',
    express.raw({ type: 'application/json', limit: '256kb' }),
    createPaymentWebhookHandler()
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, status: 'alive' });
  });

  app.get(
    '/api/ready',
    asyncHandler(async (_req: Request, res: Response) => {
      const connectivity = await checkRuntimeConnectivity();
      res.status(connectivity.ok ? 200 : 503).json({
        ...connectivity,
        geminiConfigured: aiProvider.isConfigured(),
      });
    })
  );

  app.get('/metrics', (req: Request, res: Response) => {
    const expectedToken = process.env.METRICS_BEARER_TOKEN?.trim();
    if (process.env.NODE_ENV === 'production' || expectedToken) {
      const authHeader = req.header('authorization') || '';
      if (!expectedToken || authHeader !== `Bearer ${expectedToken}`) {
        res.status(403).json({ error: 'Metrics endpoint requires authorized scraper token.', code: 'FORBIDDEN' });
        return;
      }
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.status(200).send(renderPrometheusMetrics());
  });

  // General rate limiting across modular /api/v1 endpoints
  app.use('/api/v1', createGeneralApiRateLimiter(options.apiRateLimit));
  app.use('/api/v1/auth', createAuthApiRouter());
  app.use('/api/v1/workspaces', createWorkspacesRouter());
  app.use(
    '/api/v1/workspaces/:workspaceId',
    createWorkspaceDomainRouter(options.domainRoutes)
  );
  app.use(
    '/api/v1/workspaces/:workspaceId/intelligence',
    createIntelligenceRouter({
      aiProvider: options.domainRoutes?.aiProvider,
      aiRateLimit: options.domainRoutes?.aiRateLimit,
    })
  );
  app.use(
    '/api/v1/workspaces/:workspaceId/orchestration',
    createOrchestrationRouter({
      aiProvider: options.domainRoutes?.aiProvider,
      aiRateLimit: options.domainRoutes?.aiRateLimit,
    })
  );
  app.use('/api/v1/workspaces/:workspaceId/memory', createMemoryRouter());
  app.use('/api/v1/workspaces/:workspaceId/media', createWorkspaceMediaRouter());
  app.use('/api/v1/workspaces/:workspaceId/video', createVideoRenderRouter());
  app.use('/api/v1/workspaces/:workspaceId/audio-subtitle', createAudioSubtitleRouter());
  app.use('/api/v1/workspaces/:workspaceId/audio-generation', createAudioGenerationRouter());
  app.use('/api/v1/workspaces/:workspaceId/speech-intelligence', createSpeechIntelligenceRouter());
  app.use('/api/v1/workspaces/:workspaceId/multilingual', createMultilingualRouter());
  app.use('/api/v1/workspaces/:workspaceId/quality', createQualityRouter());
  app.use('/api/v1/workspaces/:workspaceId/content-quality', createContentQualityRouter());
  app.use('/api/v1/workspaces/:workspaceId/platform-brand', createPlatformBrandRouter());
  app.use('/api/v1/workspaces/:workspaceId/social-accounts', createSocialAccountsRouter());
  app.use('/api/v1/workspaces/:workspaceId/publishing', createPublishingRouter());
  app.use('/api/v1/workspaces/:workspaceId/analytics', createAnalyticsRouter());
  app.use('/api/v1/workspaces/:workspaceId/billing', createBillingRouter());
  app.use('/api/v1/admin', createPlatformAdminRouter());
  app.use('/api/v1/workspaces/:workspaceId/video-generation', createVideoGenerationRouter());
  app.post('/api/v1/webhooks/video-generation/:provider', createVideoGenerationWebhookHandler());
  app.get('/api/v1/media/download', createSignedMediaDownloadHandler());

  // Backwards-compatible authenticated AI endpoints delegating to the backend AI provider
  app.post(
    '/api/ai/research',
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const mode = req.body?.mode === 'discover' ? 'discover' : 'chat';
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const history = Array.isArray(req.body?.history) ? req.body.history : [];

      if (!prompt) {
        res.status(400).json({ error: 'Please provide a research prompt.' });
        return;
      }

      if (mode === 'discover') {
        const result = await aiProvider.discoverResearch(prompt);
        res.json({ findings: result.data, model: result.model, usage: result.usage });
        return;
      }

      const result = await aiProvider.chatResearch(prompt, history);
      res.json({ reply: result.data, model: result.model, usage: result.usage });
    })
  );

  app.post(
    '/api/ai/script',
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const instruction =
        typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const config =
        req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};

      if (!instruction) {
        res.status(400).json({ error: 'Please enter a revision instruction.' });
        return;
      }
      if (scenes.length === 0) {
        res.status(400).json({ error: 'At least one script scene is required.' });
        return;
      }

      const result = await aiProvider.reviseScript(instruction, scenes, config);
      res.json({ ...result.data, model: result.model, usage: result.usage });
    })
  );

  app.use('/api', (req: Request, res: Response) => {
    const requestId = (req as Request & { requestId?: string }).requestId;
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
      requestId,
    });
  });

  app.use(errorHandler);

  if (enableFrontend) {
    const isProd = process.env.NODE_ENV === 'production';

    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = resolveFrontendDistDir();
      app.use(express.static(distDir));
      app.use((req: Request, res: Response, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        const indexHtml = path.join(distDir, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.sendFile(indexHtml);
        } else {
          res.status(404).send('Build output not found.');
        }
      });
    }
  }

  return app;
}

const normalizedArgv = process.argv[1]?.replace(/\\/g, '/') ?? '';
const isDirectExecution =
  normalizedArgv.endsWith('/server.ts') || normalizedArgv.endsWith('/server.js');

if (isDirectExecution) {
  const env = validateServerEnv();
  createApp()
    .then((app) => {
      const server = app.listen(env.port, '0.0.0.0', () => {
        console.log(`ZunoWave server running on http://0.0.0.0:${env.port}`);
      });

      const shutdown = async () => {
        server.close();
        await closeAllRateLimitStores();
        await prisma.$disconnect();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
