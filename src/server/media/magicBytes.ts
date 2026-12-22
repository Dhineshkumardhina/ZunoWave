import path from 'path';
import { HttpError } from '../http/errors.ts';

export const SUPPORTED_MEDIA_TYPES = [
  'MP4',
  'MOV',
  'WEBM',
  'MP3',
  'WAV',
  'AAC',
  'PNG',
  'JPG',
  'JPEG',
  'WEBP',
  'SRT',
  'VTT',
] as const;

export type SupportedMediaType = (typeof SUPPORTED_MEDIA_TYPES)[number];

export interface DetectedMediaSignature {
  mediaType: SupportedMediaType;
  mimeType: string;
  category: 'VIDEO' | 'AUDIO' | 'IMAGE' | 'SUBTITLE';
}

export function getMaxMediaUploadBytes(): number {
  const configured = Number(process.env.MEDIA_MAX_UPLOAD_BYTES);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return 250 * 1024 * 1024; // 250 MB default
}

export function sanitizeMediaFilename(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, '/')).replace(/\0/g, '');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new HttpError(400, 'INVALID_FILENAME', 'Filename is invalid after sanitization.');
  }
  return cleaned.slice(0, 180);
}

export function scanMediaBuffer(buffer: Buffer): { clean: boolean; reason?: string } {
  if (buffer.length === 0) {
    return { clean: false, reason: 'Empty file buffer.' };
  }
  // Reject executable binaries (PE MZ, ELF, Mach-O, shebang scripts)
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return { clean: false, reason: 'Executable PE/MZ header rejected.' };
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return { clean: false, reason: 'Executable ELF header rejected.' };
  }
  if (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) {
    return { clean: false, reason: 'Shell script shebang rejected.' };
  }
  const headText = buffer.subarray(0, Math.min(2048, buffer.length)).toString('utf8');
  if (/<script[\s>]/i.test(headText) || /<\?php/i.test(headText)) {
    return { clean: false, reason: 'Embedded script markup rejected.' };
  }
  return { clean: true };
}

/**
 * Validates actual binary file signatures (magic bytes) rather than trusting file extensions.
 */
export function detectMediaSignature(
  buffer: Buffer,
  declaredMime?: string
): DetectedMediaSignature {
  const scan = scanMediaBuffer(buffer);
  if (!scan.clean) {
    throw new HttpError(400, 'SECURITY_SCAN_FAILED', scan.reason ?? 'File failed security scan.');
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mediaType: 'PNG', mimeType: 'image/png', category: 'IMAGE' };
  }

  // JPEG / JPG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const type: SupportedMediaType =
      declaredMime?.toLowerCase().includes('jpg') ? 'JPG' : 'JPEG';
    return { mediaType: type, mimeType: 'image/jpeg', category: 'IMAGE' };
  }

  // RIFF container: WAV (RIFF....WAVE) or WEBP (RIFF....WEBP)
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF'
  ) {
    const form = buffer.subarray(8, 12).toString('ascii');
    if (form === 'WEBP') {
      return { mediaType: 'WEBP', mimeType: 'image/webp', category: 'IMAGE' };
    }
    if (form === 'WAVE') {
      return { mediaType: 'WAV', mimeType: 'audio/wav', category: 'AUDIO' };
    }
  }

  // WEBM (EBML): 1A 45 DF A3
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return { mediaType: 'WEBM', mimeType: 'video/webm', category: 'VIDEO' };
  }

  // ISO BMFF (MP4 / MOV / M4A-AAC): 'ftyp' at offset 4
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') {
      return { mediaType: 'MOV', mimeType: 'video/quicktime', category: 'VIDEO' };
    }
    if (brand === 'M4A ' || brand === 'M4B ') {
      return { mediaType: 'AAC', mimeType: 'audio/aac', category: 'AUDIO' };
    }
    return { mediaType: 'MP4', mimeType: 'video/mp4', category: 'VIDEO' };
  }

  // QuickTime atom without ftyp (moov/mdat/wide/free)
  if (
    buffer.length >= 8 &&
    ['moov', 'mdat', 'wide', 'free'].includes(buffer.subarray(4, 8).toString('ascii'))
  ) {
    return { mediaType: 'MOV', mimeType: 'video/quicktime', category: 'VIDEO' };
  }

  // MP3: 'ID3' or MPEG audio frame sync (FF FB / FF F3 / FF F2)
  if (
    (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') ||
    (buffer.length >= 2 &&
      buffer[0] === 0xff &&
      (buffer[1] === 0xfb || buffer[1] === 0xf3 || buffer[1] === 0xf2))
  ) {
    return { mediaType: 'MP3', mimeType: 'audio/mpeg', category: 'AUDIO' };
  }

  // AAC ADTS frame sync: FF F1 or FF F9
  if (
    buffer.length >= 2 &&
    buffer[0] === 0xff &&
    (buffer[1] === 0xf1 || buffer[1] === 0xf9)
  ) {
    return { mediaType: 'AAC', mimeType: 'audio/aac', category: 'AUDIO' };
  }

  // Subtitles: VTT & SRT
  const textSample = buffer
    .subarray(0, Math.min(4096, buffer.length))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();

  if (textSample.startsWith('WEBVTT')) {
    return { mediaType: 'VTT', mimeType: 'text/vtt', category: 'SUBTITLE' };
  }

  if (/^\d+\r?\n\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/.test(textSample)) {
    return { mediaType: 'SRT', mimeType: 'application/x-subrip', category: 'SUBTITLE' };
  }

  throw new HttpError(
    400,
    'UNSUPPORTED_MEDIA_SIGNATURE',
    'Uploaded file signature does not match any supported media format (MP4, MOV, WEBM, MP3, WAV, AAC, PNG, JPG, JPEG, WebP, SRT, VTT).'
  );
}
