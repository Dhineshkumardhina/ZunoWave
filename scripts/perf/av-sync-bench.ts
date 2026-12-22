import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { resolveFfmpegPath } from '../../src/server/media/ffmpegBinary.ts';

const execFileAsync = promisify(execFile);

interface AvSyncResult {
  fps: number;
  resolution: string;
  videoDurationSec: number;
  audioDurationSec: number;
  initialPtsOffsetMs: number;
  endOffsetMs: number;
  driftMs: number;
  within40msTarget: boolean;
}

async function probeStartAndDuration(ffmpeg: string, filePath: string) {
  let stderr = '';
  try {
    await execFileAsync(ffmpeg, ['-i', filePath]);
  } catch (err) {
    stderr = (err as { stderr?: string }).stderr || '';
  }

  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const startMatch = stderr.match(/start:\s*(-?\d+(?:\.\d+)?)/);
  const durationSec = durMatch
    ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
    : 0;
  const startSec = startMatch ? Number(startMatch[1]) : 0;
  return { durationSec, startSec };
}

async function measureFpsSync(ffmpeg: string, tmpDir: string, fps: number): Promise<AvSyncResult> {
  const outPath = path.join(tmpDir, `av_sync_${fps}fps.mp4`);

  await execFileAsync(ffmpeg, [
    '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=${fps}:duration=4`,
    '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=44100:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest',
    outPath,
  ]);

  // Extract individual stream durations via stream-copy to verify A vs V alignment
  const vOnly = path.join(tmpDir, `v_${fps}.mp4`);
  const aOnly = path.join(tmpDir, `a_${fps}.m4a`);
  await execFileAsync(ffmpeg, ['-y', '-i', outPath, '-an', '-c:v', 'copy', vOnly]);
  await execFileAsync(ffmpeg, ['-y', '-i', outPath, '-vn', '-c:a', 'copy', aOnly]);

  const vInfo = await probeStartAndDuration(ffmpeg, vOnly);
  const aInfo = await probeStartAndDuration(ffmpeg, aOnly);

  const initialPtsOffsetMs = Number(((aInfo.startSec - vInfo.startSec) * 1000).toFixed(2));
  const endOffsetMs = Number(
    (((aInfo.startSec + aInfo.durationSec) - (vInfo.startSec + vInfo.durationSec)) * 1000).toFixed(2)
  );
  const driftMs = Number((endOffsetMs - initialPtsOffsetMs).toFixed(2));

  return {
    fps,
    resolution: '1920x1080',
    videoDurationSec: Number(vInfo.durationSec.toFixed(3)),
    audioDurationSec: Number(aInfo.durationSec.toFixed(3)),
    initialPtsOffsetMs,
    endOffsetMs,
    driftMs,
    within40msTarget: Math.abs(initialPtsOffsetMs) <= 40 && Math.abs(endOffsetMs) <= 40,
  };
}

async function main() {
  const ffmpeg = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-avsync-'));
  try {
    const results: AvSyncResult[] = [];
    for (const fps of [24, 30, 60]) {
      results.push(await measureFpsSync(ffmpeg, tmpDir, fps));
    }
    console.log(JSON.stringify({ results }, null, 2));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
