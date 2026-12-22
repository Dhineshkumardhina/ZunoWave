export interface PronunciationEntry {
  term: string;
  ipaOrPhonetic: string;
  aliasText?: string | null;
  locale: string;
}

/**
 * Escapes XML special characters for safe SSML rendering.
 */
function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Validates basic SSML safety (rejects script/entity injection and ensures <speak> root).
 */
export function sanitizeSsmlInput(ssml: string): string {
  const trimmed = ssml.trim();
  if (/<!(?:DOCTYPE|ENTITY)|<script\b/i.test(trimmed)) {
    throw new Error('Unsafe XML/SSML construct rejected.');
  }
  if (!/^<speak[\s>]/i.test(trimmed)) {
    return `<speak>${trimmed}</speak>`;
  }
  return trimmed;
}

/**
 * Applies workspace pronunciation rules to plain text or builds SSML <sub>/<phoneme> tags.
 */
export function applyPronunciationRules(params: {
  text: string;
  locale: string;
  rules: PronunciationEntry[];
  supportsSsml: boolean;
  useSsml: boolean;
}): { text: string; ssmlApplied: boolean } {
  const matching = params.rules.filter(
    (r) => r.locale === params.locale || r.locale.split('-')[0] === params.locale.split('-')[0]
  );

  if (matching.length === 0) {
    if (params.useSsml && params.supportsSsml) {
      return { text: sanitizeSsmlInput(params.text), ssmlApplied: true };
    }
    return { text: params.text, ssmlApplied: false };
  }

  let out = params.text;
  if (params.supportsSsml && (params.useSsml || matching.some((m) => m.ipaOrPhonetic))) {
    const alreadySsml = /^<speak[\s>]/i.test(out.trim());
    out = alreadySsml ? sanitizeSsmlInput(out) : `<speak>${escapeXml(out)}</speak>`;
    for (const rule of matching) {
      const escapedTerm = rule.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escapedTerm}\\b`, 'gi');
      const replacement = rule.aliasText
        ? `<sub alias="${escapeXml(rule.aliasText)}">${escapeXml(rule.term)}</sub>`
        : `<phoneme alphabet="ipa" ph="${escapeXml(rule.ipaOrPhonetic)}">${escapeXml(rule.term)}</phoneme>`;
      out = out.replace(regex, replacement);
    }
    return { text: out, ssmlApplied: true };
  }

  // Fallback for providers without SSML: substitute aliasText when available
  for (const rule of matching) {
    if (!rule.aliasText) continue;
    const escapedTerm = rule.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escapedTerm}\\b`, 'gi'), rule.aliasText);
  }
  return { text: out, ssmlApplied: false };
}

/**
 * Splits long scripts into bounded segments respecting sentence boundaries.
 */
export function segmentScriptForTts(text: string, maxSegmentChars: number): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  if (normalized.length <= maxSegmentChars) return [normalized];

  // If SSML, keep intact if under 2x limit or strip outer <speak> for chunking
  const isSsml = /^<speak[\s>]/i.test(normalized);
  const inner = isSsml
    ? normalized.replace(/^<speak[^>]*>/i, '').replace(/<\/speak>\s*$/i, '').trim()
    : normalized;

  const sentences = inner.split(/(?<=[.!?।])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxSegmentChars) {
      if (current) {
        chunks.push(isSsml ? `<speak>${current}</speak>` : current);
        current = '';
      }
      // Hard-split oversized sentence on word boundaries
      const words = sentence.split(/\s+/);
      let part = '';
      for (const word of words) {
        if ((part + ' ' + word).trim().length > maxSegmentChars) {
          if (part) chunks.push(isSsml ? `<speak>${part}</speak>` : part);
          part = word.slice(0, maxSegmentChars);
        } else {
          part = (part + ' ' + word).trim();
        }
      }
      if (part) current = part;
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length > maxSegmentChars) {
      chunks.push(isSsml ? `<speak>${current}</speak>` : current);
      current = sentence;
    } else {
      current = candidate;
    }
  }

  if (current) {
    chunks.push(isSsml ? `<speak>${current}</speak>` : current);
  }

  return chunks;
}
