import { createApp } from '../../server.ts';

interface LoadResult {
  concurrency: number;
  requests: number;
  durationMs: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  errors: number;
  rssMb: number;
  heapUsedMb: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function runStage(baseUrl: string, concurrency: number, durationMs = 4000): Promise<LoadResult> {
  const latencies: number[] = [];
  let errors = 0;
  const start = performance.now();
  const stopAt = start + durationMs;

  const workers = Array.from({ length: concurrency }, async () => {
    while (performance.now() < stopAt) {
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (!res.ok) errors++;
      } catch {
        errors++;
      } finally {
        latencies.push(performance.now() - t0);
      }
    }
  });

  await Promise.all(workers);
  const elapsedMs = performance.now() - start;
  latencies.sort((a, b) => a - b);
  const mem = process.memoryUsage();

  return {
    concurrency,
    requests: latencies.length,
    durationMs: Number(elapsedMs.toFixed(1)),
    rps: Number(((latencies.length / elapsedMs) * 1000).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    errors,
    rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
  };
}

async function main() {
  const app = await createApp({ enableFrontend: false });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  // Warmup
  await fetch(`${baseUrl}/api/health`);

  const results: LoadResult[] = [];
  for (const c of [10, 25, 50, 100]) {
    results.push(await runStage(baseUrl, c, 4000));
  }

  console.log(JSON.stringify({ baseUrl, results }, null, 2));
  server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
