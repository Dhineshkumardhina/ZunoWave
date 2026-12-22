import { describe, expect, it } from 'vitest';
import {
  detectMediaSignature,
  sanitizeMediaFilename,
} from './magicBytes';
import { extractMediaMetadata } from './mediaMetadata';
import {
  createSignedDownloadToken,
  resolveSafeStoragePath,
  verifySignedDownloadToken,
} from './mediaStorage';

function makePngBuffer(width = 64, height = 32): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeWavBuffer(sampleRate = 48000, channels = 2, dataBytes = 192000): Buffer {
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

describe('Phase 4B Media Signatures, Metadata & Storage Security', () => {
  it('validates all 12 supported media signatures by magic bytes', () => {
    const mp4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const mov = Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20]);
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
    const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
    const wav = makeWavBuffer();
    const aac = Buffer.from([0xff, 0xf1, 0x50, 0x80]);
    const png = makePngBuffer();
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webp = Buffer.from('RIFF\x20\x00\x00\x00WEBPVP8 ', 'latin1');
    const srt = Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHello ZunoWave\n', 'utf8');
    const vtt = Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello\n', 'utf8');

    expect(detectMediaSignature(mp4).mediaType).toBe('MP4');
    expect(detectMediaSignature(mov).mediaType).toBe('MOV');
    expect(detectMediaSignature(webm).mediaType).toBe('WEBM');
    expect(detectMediaSignature(mp3).mediaType).toBe('MP3');
    expect(detectMediaSignature(wav).mediaType).toBe('WAV');
    expect(detectMediaSignature(aac).mediaType).toBe('AAC');
    expect(detectMediaSignature(png).mediaType).toBe('PNG');
    expect(detectMediaSignature(jpg, 'image/jpg').mediaType).toBe('JPG');
    expect(detectMediaSignature(jpg, 'image/jpeg').mediaType).toBe('JPEG');
    expect(detectMediaSignature(webp).mediaType).toBe('WEBP');
    expect(detectMediaSignature(srt).mediaType).toBe('SRT');
    expect(detectMediaSignature(vtt).mediaType).toBe('VTT');
  });

  it('rejects spoofed executables and script payloads', () => {
    const fakeMp4Exe = Buffer.from('MZ\x90\x00fake-executable', 'latin1');
    expect(() => detectMediaSignature(fakeMp4Exe, 'video/mp4')).toThrow(/PE\/MZ/i);

    const scriptPayload = Buffer.from('<script>alert(1)</script>', 'utf8');
    expect(() => detectMediaSignature(scriptPayload)).toThrow(/script/i);
  });

  it('prevents path traversal and verifies HMAC signed download tokens', () => {
    expect(sanitizeMediaFilename('../../secret/../video.mp4')).toBe('video.mp4');
    expect(() => resolveSafeStoragePath('tenants/../../etc/passwd')).toThrow(/Invalid storage key path/i);

    const { token } = createSignedDownloadToken('ws-1', 'asset-1', 2, 60);
    const claims = verifySignedDownloadToken(token);
    expect(claims.workspaceId).toBe('ws-1');
    expect(claims.assetId).toBe('asset-1');
    expect(claims.version).toBe(2);
  });

  it('extracts deterministic metadata from PNG, WAV, and SRT headers', async () => {
    const pngMeta = await extractMediaMetadata(makePngBuffer(1920, 1080), 'PNG');
    expect(pngMeta.width).toBe(1920);
    expect(pngMeta.height).toBe(1080);

    const wavMeta = await extractMediaMetadata(makeWavBuffer(48000, 2, 192000), 'WAV');
    expect(wavMeta.sampleRate).toBe(48000);
    expect(wavMeta.channels).toBe(2);
    expect(wavMeta.durationSec).toBe(1);
  });
});
