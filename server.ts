import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL = 'gemini-helium';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Model response did not contain valid JSON.');
  }
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(getGeminiClient()),
    });
  });

  app.post('/api/ai/research', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in the server environment.',
      });
      return;
    }

    const mode = req.body?.mode === 'discover' ? 'discover' : 'chat';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!prompt) {
      res.status(400).json({ error: 'Please provide a research prompt.' });
      return;
    }

    try {
      if (mode === 'discover') {
        const systemPrompt = [
          'You are the ZunoWave AI Research Agent.',
          'Generate 3 high-signal content opportunities for a B2B/creator video studio based on the user prompt.',
          'Respond ONLY with valid JSON matching this exact schema:',
          '{"findings":[{"topic":"string","angle":"string","trendScore":"XX/100","relevance":"XX%","competition":"Low|Medium|High"}]}',
        ].join(' ');

        const interaction = await client.interactions.create({
          model: MODEL,
          store: false,
          system_instruction: systemPrompt,
          input: prompt.slice(0, 2000),
        });

        const text = typeof interaction.output_text === 'string' ? interaction.output_text : '';
        if (!text) {
          res.status(502).json({ error: 'Empty response received from Gemini.' });
          return;
        }

        const parsed = extractJsonObject(text) as { findings?: unknown[] };
        const rawFindings = Array.isArray(parsed?.findings) ? parsed.findings : [];
        if (rawFindings.length === 0) {
          res.status(502).json({ error: 'Gemini returned no structured research findings.' });
          return;
        }

        const findings = rawFindings.slice(0, 5).map((item, idx) => {
          const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const comp = rec.competition;
          const safeCompetition =
            comp === 'Low' || comp === 'Medium' || comp === 'High' ? comp : 'Medium';
          return {
            id: `rf-ai-${Date.now()}-${idx}`,
            topic: String(rec.topic ?? 'Untitled Research Topic').slice(0, 120),
            angle: String(rec.angle ?? '').slice(0, 200),
            trendScore: String(rec.trendScore ?? '85/100').slice(0, 16),
            relevance: String(rec.relevance ?? '90%').slice(0, 16),
            competition: safeCompetition,
          };
        });

        res.json({ findings });
        return;
      }

      const recentHistory = history
        .slice(-8)
        .map((m: unknown) => {
          const msg = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
          const role = msg.role === 'user' ? 'User' : 'Agent';
          const text = typeof msg.text === 'string' ? msg.text.slice(0, 600) : '';
          return text ? `${role}: ${text}` : '';
        })
        .filter(Boolean)
        .join('\n');

      const interaction = await client.interactions.create({
        model: MODEL,
        store: false,
        system_instruction:
          'You are the ZunoWave Research Agent assisting video producers and strategists. Give crisp, actionable, data-oriented answers under 120 words with no markdown code fences.',
        input: recentHistory
          ? `Conversation context:\n${recentHistory}\n\nUser: ${prompt.slice(0, 2000)}`
          : prompt.slice(0, 2000),
      });

      const reply = typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!reply) {
        res.status(502).json({ error: 'Empty reply received from Gemini.' });
        return;
      }

      res.json({ reply });
    } catch (err) {
      console.error('[api/ai/research] error:', err);
      const message = err instanceof Error ? err.message : 'Research request failed.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/script', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in the server environment.',
      });
      return;
    }

    const instruction =
      typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
    const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
    const config = req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};

    if (!instruction) {
      res.status(400).json({ error: 'Please enter a revision instruction.' });
      return;
    }
    if (scenes.length === 0) {
      res.status(400).json({ error: 'At least one script scene is required.' });
      return;
    }

    try {
      const sanitizedScenes = scenes.slice(0, 12).map((scene: unknown, idx: number) => {
        const s = (scene && typeof scene === 'object' ? scene : {}) as Record<string, unknown>;
        return {
          id: String(s.id ?? `sc-${idx + 1}`),
          indexLabel: String(s.indexLabel ?? `SCENE 0${idx + 1}`),
          timeRange: String(s.timeRange ?? '00:00–00:30'),
          title: String(s.title ?? '').slice(0, 160),
          visualDirection: String(s.visualDirection ?? '').slice(0, 800),
          narration: String(s.narration ?? '').slice(0, 1200),
        };
      });

      const systemPrompt = [
        'You are the ZunoWave Script Agent inside AI Script Studio.',
        'Revise the provided scenes strictly according to the user instruction and studio configuration.',
        'Preserve scene ids, indexLabel, and timeRange unless the instruction asks to change timing.',
        'Respond ONLY with valid JSON matching:',
        '{"summary":"one concise sentence describing the revision","updatedScenes":[{"id":"string","indexLabel":"string","timeRange":"string","title":"string","visualDirection":"string","narration":"string"}]}',
      ].join(' ');

      const interaction = await client.interactions.create({
        model: MODEL,
        store: false,
        system_instruction: systemPrompt,
        input: JSON.stringify({
          instruction: instruction.slice(0, 1000),
          config,
          scenes: sanitizedScenes,
        }),
      });

      const text = typeof interaction.output_text === 'string' ? interaction.output_text : '';
      if (!text) {
        res.status(502).json({ error: 'Empty response received from Gemini.' });
        return;
      }

      const parsed = extractJsonObject(text) as {
        summary?: unknown;
        updatedScenes?: unknown[];
      };

      const updatedRaw = Array.isArray(parsed?.updatedScenes) ? parsed.updatedScenes : [];
      if (updatedRaw.length === 0) {
        res.status(502).json({ error: 'Gemini returned no updated script scenes.' });
        return;
      }

      const updatedScenes = updatedRaw.slice(0, 12).map((scene, idx) => {
        const s = (scene && typeof scene === 'object' ? scene : {}) as Record<string, unknown>;
        const fallback = sanitizedScenes[idx] ?? sanitizedScenes[0];
        return {
          id: String(s.id ?? fallback.id),
          indexLabel: String(s.indexLabel ?? fallback.indexLabel),
          timeRange: String(s.timeRange ?? fallback.timeRange),
          title: String(s.title ?? fallback.title).slice(0, 160),
          visualDirection: String(s.visualDirection ?? fallback.visualDirection).slice(0, 1000),
          narration: String(s.narration ?? fallback.narration).slice(0, 1500),
        };
      });

      res.json({
        summary:
          typeof parsed?.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Applied AI revision across script scenes.',
        updatedScenes,
      });
    } catch (err) {
      console.error('[api/ai/script] error:', err);
      const message = err instanceof Error ? err.message : 'Script revision failed.';
      res.status(502).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ZunoWave server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
