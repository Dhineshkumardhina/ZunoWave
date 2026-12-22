import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { resolveFfmpegPath } from '../../src/server/media/ffmpegBinary.ts';

const execFileAsync = promisify(execFile);

interface RenderBenchResult {
  scenario: string;
  resolution: string;
  sourceDurationSec: number;
  renderTimeMs: number;
  outputBytes: number;
  decodeValid: boolean;
}

async function measureRender(
  ffmpeg: string,
  scenario: string,
  resolution: string,
  args: string[],
  outPath: string,
  sourceDurationSec = 4
): Promise<RenderBenchResult> {
  const t0 = performance.now();
  await execFileAsync(ffmpeg, args, { timeout: 120_000 });
  const renderTimeMs = Number((performance.now() - t0).toFixed(1));
  const stat = await fs.stat(outPath);

  // Decode validation: decode output stream to null sink to verify frame/packet integrity
  let decodeValid: boolean;
  try {
    await execFileAsync(ffmpeg, ['-v', 'error', '-i', outPath, '-f', 'null', '-'], {
      timeout: 30_000,
    });
    decodeValid = true;
  } catch {
    decodeValid = false;
  }

  return {
    scenario,
    resolution,
    sourceDurationSec,
    renderTimeMs,
    outputBytes: stat.size,
    decodeValid,
  };
}

async function main() {
  const ffmpeg = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-perf-media-'));

  try {
    const src1080 = path.join(tmpDir, 'src_1080p.mp4');
    const srcClip2 = path.join(tmpDir, 'src_clip2.mp4');
    const bgAudio = path.join(tmpDir, 'bg_music.wav');
    const srtPath = path.join(tmpDir, 'captions.srt');

    // Generate 4s synthetic 1080p test video with audio tone
    await execFileAsync(ffmpeg, [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      src1080,
    ]);

    await fs.copyFile(src1080, srcClip2);

    await execFileAsync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', bgAudio,
    ]);

    await fs.writeFile(
      srtPath,
      '1\n00:00:00,200 --> 00:00:03,500\nZunoWave Media Performance Benchmark\n',
      'utf8'
    );

    const results: RenderBenchResult[] = [];

    const targets: Array<{ label: string; res: string; scale: string }> = [
      { label: '480p_transcode', res: '854x480', scale: 'scale=854:480' },
      { label: '720p_transcode', res: '1280x720', scale: 'scale=1280:720' },
      { label: '1080p_transcode', res: '1920x1080', scale: 'scale=1920:1080' },
      { label: '4k_transcode', res: '3840x2160', scale: 'scale=3840:2160' },
    ];

    for (const t of targets) {
      const out = path.join(tmpDir, `${t.label}.mp4`);
      results.push(
        await measureRender(
          ffmpeg,
          t.label,
          t.res,
          [
            '-y', '-i', src1080,
            '-vf', t.scale,
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-threads', '2',
            out,
          ],
          out
        )
      );
    }

    // Video merge (concat demuxer)
    const concatList = path.join(tmpDir, 'concat.txt');
    await fs.writeFile(
      concatList,
      `file '${src1080.replace(/'/g, "'\\''")}'\nfile '${srcClip2.replace(/'/g, "'\\''")}'\n`,
      'utf8'
    );
    const mergedOut = path.join(tmpDir, 'merged.mp4');
    results.push(
      await measureRender(
        ffmpeg,
        'video_merge_2clips',
        '1920x1080',
        ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', mergedOut],
        mergedOut,
        8
      )
    );

    // Audio mixing (amix)
    const mixedOut = path.join(tmpDir, 'audio_mixed.mp4');
    results.push(
      await measureRender(
        ffmpeg,
        'audio_mix_amix',
        '1920x1080',
        [
          '-y', '-i', src1080, '-i', bgAudio,
          '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first:dropout_transition=2[aout]',
          '-map', '0:v', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac',
          mixedOut,
        ],
        mixedOut
      )
    );

    // Subtitle burn-in
    const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const subOut = path.join(tmpDir, 'subtitled.mp4');
    results.push(
      await measureRender(
        ffmpeg,
        'subtitle_burn_in',
        '1920x1080',
        [
          '-y', '-i', src1080,
          '-vf', `subtitles='${escapedSrt}'`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-c:a', 'copy', '-threads', '2',
          subOut,
        ],
        subOut
      )
    );

    console.log(JSON.stringify({ ffmpeg, results }, null, 2));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
