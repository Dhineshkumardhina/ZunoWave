import type { SubtitleCue } from '../../media/subtitleEngine.ts';

function levenshteinDistance<T>(a: T[], b: T[]): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array<number>(b.length + 1).fill(0)
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function normalizeForWer(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function computeWordErrorRate(reference: string, hypothesis: string): number {
  const refWords = normalizeForWer(reference);
  const hypWords = normalizeForWer(hypothesis);
  if (refWords.length === 0) return hypWords.length === 0 ? 0 : 1;
  const dist = levenshteinDistance(refWords, hypWords);
  return Number((dist / refWords.length).toFixed(4));
}

export function computeCharacterErrorRate(reference: string, hypothesis: string): number {
  const refChars = Array.from(reference.toLowerCase().trim());
  const hypChars = Array.from(hypothesis.toLowerCase().trim());
  if (refChars.length === 0) return hypChars.length === 0 ? 0 : 1;
  const dist = levenshteinDistance(refChars, hypChars);
  return Number((dist / refChars.length).toFixed(4));
}

export function evaluateSubtitleReadability(cues: SubtitleCue[]) {
  if (cues.length === 0) {
    return { avgCharsPerSec: 0, maxCharsPerSec: 0, readable: true };
  }
  const rates = cues.map((c) => {
    const dur = Math.max(0.2, c.endSec - c.startSec);
    return c.text.length / dur;
  });
  const avgCharsPerSec = Number(
    (rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(2)
  );
  const maxCharsPerSec = Number(Math.max(...rates).toFixed(2));
  return {
    avgCharsPerSec,
    maxCharsPerSec,
    readable: maxCharsPerSec <= 25,
  };
}
