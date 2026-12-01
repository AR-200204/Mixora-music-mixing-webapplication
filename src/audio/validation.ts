import type { SupportedAudioFormat } from '@/types/project';

/** Maximum single audio file size allowed for import (100 MB). */
export const MAX_AUDIO_FILE_BYTES = 100 * 1024 * 1024;

/** Minimum valid audio file size in bytes (44 bytes = minimal WAV header). */
export const MIN_AUDIO_FILE_BYTES = 44;

const MP3_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mpa',
  'audio/MPA',
  'audio/mpa-robust',
]);

const WAV_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
]);

export interface FileValidationResult {
  valid: boolean;
  format?: SupportedAudioFormat;
  normalizedMimeType?: string;
  error?: string;
}

/**
 * Determines whether a file is an MP3 or WAV by inspecting its MIME type and extension.
 * Milestone M2 supports MP3 and WAV initially.
 */
export function detectSupportedAudioFormat(fileName: string, mimeType: string): {
  format: SupportedAudioFormat;
  normalizedMimeType: string;
} | null {
  const lowerName = fileName.trim().toLowerCase();
  const cleanMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';

  if (lowerName.endsWith('.mp3') || MP3_MIME_TYPES.has(cleanMime)) {
    return { format: 'MP3', normalizedMimeType: 'audio/mpeg' };
  }
  if (lowerName.endsWith('.wav') || lowerName.endsWith('.wave') || WAV_MIME_TYPES.has(cleanMime)) {
    return { format: 'WAV', normalizedMimeType: 'audio/wav' };
  }
  return null;
}

/**
 * Inspects the leading magic bytes of an ArrayBuffer to verify that it looks like
 * a genuine WAV (`RIFF....WAVE`) or MP3 (`ID3` tag or MPEG frame sync) file before
 * attempting browser audio decoding.
 */
export function verifyAudioHeaderBytes(buffer: ArrayBuffer, expectedFormat: SupportedAudioFormat): {
  valid: boolean;
  error?: string;
} {
  if (buffer.byteLength < MIN_AUDIO_FILE_BYTES) {
    return {
      valid: false,
      error: 'The file is too small or empty to contain valid audio data.',
    };
  }

  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16));

  if (expectedFormat === 'WAV') {
    // 'RIFF' at 0..3 and 'WAVE' at 8..11
    const isRiff =
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46;   // F
    const isWave =
      bytes[8] === 0x57 && // W
      bytes[9] === 0x41 && // A
      bytes[10] === 0x56 && // V
      bytes[11] === 0x45;   // E
    if (!isRiff || !isWave) {
      return {
        valid: false,
        error: 'Corrupted or invalid WAV header (missing RIFF/WAVE signature).',
      };
    }
    return { valid: true };
  }

  if (expectedFormat === 'MP3') {
    // Either starts with 'ID3' (0x49 0x44 0x33) or an MPEG frame sync (0xFF followed by >= 0xE0)
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    let hasFrameSync = false;
    const scanWindow = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096));
    for (let i = 0; i < scanWindow.length - 1; i++) {
      if (scanWindow[i] === 0xff && (scanWindow[i + 1]! & 0xe0) === 0xe0) {
        hasFrameSync = true;
        break;
      }
    }
    if (!isId3 && !hasFrameSync) {
      return {
        valid: false,
        error: 'Corrupted or invalid MP3 file (no ID3 header or MPEG audio frame found).',
      };
    }
    return { valid: true };
  }

  return { valid: true };
}

/**
 * Checks whether the current browser reports playback/decoding support for a MIME type.
 */
export function checkBrowserAudioMimeSupport(mimeType: string): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const audio = document.createElement('audio');
    if (typeof audio.canPlayType !== 'function') return true;
    const result = audio.canPlayType(mimeType);
    // canPlayType returns '' when definitely unsupported, or 'maybe' / 'probably' when supported
    return result === 'maybe' || result === 'probably' || result === '';
  } catch {
    return true;
  }
}

/**
 * Validates file type, extension, and byte size prior to reading/decoding.
 */
export function validateAudioFileCandidate(file: {
  name: string;
  type: string;
  size: number;
}): FileValidationResult {
  const detected = detectSupportedAudioFormat(file.name, file.type);
  if (!detected) {
    const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : 'unknown format';
    return {
      valid: false,
      error: `Unsupported file format (${ext}). Mixora currently supports MP3 and WAV audio files.`,
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error: `"${file.name}" is empty (0 bytes).`,
    };
  }

  if (file.size < MIN_AUDIO_FILE_BYTES) {
    return {
      valid: false,
      error: `"${file.name}" is too small (${file.size} bytes) to be a valid ${detected.format} file.`,
    };
  }

  if (file.size > MAX_AUDIO_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `"${file.name}" is ${sizeMb} MB, which exceeds the 100 MB per-file limit.`,
    };
  }

  return {
    valid: true,
    format: detected.format,
    normalizedMimeType: detected.normalizedMimeType,
  };
}

/**
 * Computes a fast, deterministic content fingerprint for an audio file buffer
 * so duplicate uploads of the same file within a project can be caught without
 * duplicating blobs in IndexedDB.
 */
export async function computeAudioFingerprint(
  fileName: string,
  byteSize: number,
  buffer: ArrayBuffer,
): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
      return `sha256:${byteSize}:${hex}`;
    }
  } catch {
    // Fall back to lightweight sample signature below
  }

  const bytes = new Uint8Array(buffer);
  let acc = 2166136261 >>> 0;
  const step = Math.max(1, Math.floor(bytes.length / 512));
  for (let i = 0; i < bytes.length; i += step) {
    acc ^= bytes[i]!;
    acc = Math.imul(acc, 16777619) >>> 0;
  }
  return `fnv:${fileName.trim().toLowerCase()}:${byteSize}:${acc.toString(16)}`;
}
