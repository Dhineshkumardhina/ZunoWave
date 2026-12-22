import { spawn } from 'child_process';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import type {
  FillerWordMatch,
  SilenceRegion,
  VadRegion,
  WordTimestamp,
} from '../providers/sttProvider.ts';

const FILLER_WORDS = new Set([
  'um',
  'uh',
  'erm',
  'hmm',
  'ah',
  'like',
  'basically',
  'actually',
  'literally',
  'youknow',
  'aama',
  'athavathu',
  'matlab',
  'yani',
  'ஆமா',
  'அதாவது',
  'मतलब',
  'तो',
]);

/**
 * Runs FFmpeg silencedetect filter to deterministically detect silence and voice activity regions.
 */
export async function detectSilenceAndVad(
  audioPath: string,
  durationSec: number,
  noiseDb = -35,
  minSilenceSec = 0.4
): Promise<{ silences: SilenceRegion[]; vadRegions: VadRegion[] }> {
  const ffmpegPath = await resolveFfmpegPath();

  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        '-hide_banner',
        '-i',
        audioPath,
        '-af',
        `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
        '-f',
        'null',
        '-',
      ],
      { shell: false, windowsHide: true }
    );
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg silencedetect timed out.'));
    }, 20_000);
    child.stderr.on('data', (d) => {
      out += d.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });

  const silences: SilenceRegion[] = [];
  let currentStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (endMatch) {
      const endSec = Number(endMatch[1]);
      const dur = Number(endMatch[2]);
      const startSec = currentStart ?? Math.max(0, Number((endSec - dur).toFixed(3)));
      silences.push({
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(dur.toFixed(3)),
      });
      currentStart = null;
    }
  }

  // Derive voice activity regions as the complement of silence regions
  const vadRegions: VadRegion[] = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.startSec > cursor + 0.05) {
      vadRegions.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: s.startSec,
        durationSec: Number((s.startSec - cursor).toFixed(3)),
      });
    }
    cursor = Math.max(cursor, s.endSec);
  }
  if (durationSec > cursor + 0.05) {
    vadRegions.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(durationSec.toFixed(3)),
      durationSec: Number((durationSec - cursor).toFixed(3)),
    });
  }

  return { silences, vadRegions };
}

/**
 * Identifies filler words and hesitations within a segment's word timestamps or text.
 */
export function detectFillerWords(
  text: string,
  words: WordTimestamp[],
  segStart: number,
  segEnd: number
): FillerWordMatch[] {
  const matches: FillerWordMatch[] = [];
  if (words.length > 0) {
    for (const w of words) {
      const normalized = w.word.toLowerCase().replace(/[.,!?;:"'()]/g, '').trim();
      if (FILLER_WORDS.has(normalized)) {
        matches.push({
          word: w.word,
          startSec: w.startSec,
          endSec: w.endSec,
          reason: /^(um|uh|erm|hmm|ah)$/i.test(normalized) ? 'hesitation' : 'filler',
        });
      }
    }
    return matches;
  }

  const tokens = text.split(/\s+/).filter(Boolean);
  const step = (segEnd - segStart) / Math.max(1, tokens.length);
  tokens.forEach((tok, idx) => {
    const normalized = tok.toLowerCase().replace(/[.,!?;:"'()]/g, '').trim();
    if (FILLER_WORDS.has(normalized)) {
      matches.push({
        word: tok,
        startSec: Number((segStart + idx * step).toFixed(3)),
        endSec: Number((segStart + (idx + 1) * step).toFixed(3)),
        reason: /^(um|uh|erm|hmm|ah)$/i.test(normalized) ? 'hesitation' : 'filler',
      });
    }
  });
  return matches;
}
