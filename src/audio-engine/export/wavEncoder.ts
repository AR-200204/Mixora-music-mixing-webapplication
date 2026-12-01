import type { ChannelBufferLike } from '@/audio/decoder';
import type { ExportChannelCount, ExportSampleRate, WavBitDepth } from './types';

export interface WavEncodeOptions {
  bitDepth?: WavBitDepth;
  channels?: ExportChannelCount;
  sampleRate?: ExportSampleRate;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface ParsedWavHeader {
  riffId: string;
  waveId: string;
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataByteLength: number;
  frameCount: number;
  durationSec: number;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Export was cancelled by the user.');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * Encodes a rendered `AudioBuffer` (or `ChannelBufferLike`) into a standard
 * RIFF/WAVE PCM `ArrayBuffer` (16-bit or 24-bit signed integer little-endian).
 *
 * - Writes into a single pre-allocated `ArrayBuffer` (`44 + numFrames * blockAlign`)
 *   to avoid unnecessary memory copies on large projects.
 * - Supports mono (1 ch) and stereo (2 ch) output, downmixing stereo to mono
 *   or duplicating mono to stereo when needed.
 * - Yields periodically during encoding of long buffers so progress updates
 *   and user cancellation (`AbortSignal`) stay responsive.
 */
export async function encodeWavBuffer(
  rendered: ChannelBufferLike,
  options: WavEncodeOptions = {},
): Promise<ArrayBuffer> {
  throwIfAborted(options.signal);

  const bitDepth: WavBitDepth = options.bitDepth ?? 16;
  const targetChannels: ExportChannelCount =
    options.channels ?? (rendered.numberOfChannels >= 2 ? 2 : 1);
  const sampleRate = options.sampleRate ?? rendered.sampleRate;
  const numFrames = Math.max(0, rendered.length);

  const bytesPerSample = bitDepth === 24 ? 3 : 2;
  const blockAlign = targetChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataByteLength = numFrames * blockAlign;
  const totalBytes = 44 + dataByteLength;

  if (totalBytes > 1024 * 1024 * 1024) {
    throw new Error(
      'Rendered audio exceeds browser memory limits for a single WAV file (>1 GB). Try a shorter mix or MP3 format.',
    );
  }

  const outBuffer = new ArrayBuffer(totalBytes);
  const view = new DataView(outBuffer);
  const bytes = new Uint8Array(outBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // 1. RIFF chunk descriptor (12 bytes)
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');

  // 2. fmt sub-chunk (24 bytes)
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size = 16
  view.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  view.setUint16(22, targetChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  // 3. data sub-chunk header (8 bytes)
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  if (numFrames === 0) {
    options.onProgress?.(1);
    return outBuffer;
  }

  const srcChannels = Math.max(1, rendered.numberOfChannels);
  const ch0 = rendered.getChannelData(0);
  const ch1 = srcChannels > 1 ? rendered.getChannelData(1) : ch0;

  const chunkFrames = 65536;
  let offset = 44;

  for (let startFrame = 0; startFrame < numFrames; startFrame += chunkFrames) {
    throwIfAborted(options.signal);
    const endFrame = Math.min(numFrames, startFrame + chunkFrames);

    if (bitDepth === 16) {
      for (let i = startFrame; i < endFrame; i++) {
        if (targetChannels === 1) {
          const mono = srcChannels > 1 ? 0.5 * (ch0[i]! + ch1[i]!) : ch0[i]!;
          const clamped = Math.max(-1, Math.min(1, mono));
          const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
          view.setInt16(offset, int16, true);
          offset += 2;
        } else {
          const sL = Math.max(-1, Math.min(1, ch0[i]!));
          const sR = Math.max(-1, Math.min(1, ch1[i]!));
          const intL = sL < 0 ? Math.round(sL * 32768) : Math.round(sL * 32767);
          const intR = sR < 0 ? Math.round(sR * 32768) : Math.round(sR * 32767);
          view.setInt16(offset, intL, true);
          view.setInt16(offset + 2, intR, true);
          offset += 4;
        }
      }
    } else {
      // 24-bit signed PCM (3 bytes per sample, little-endian)
      for (let i = startFrame; i < endFrame; i++) {
        if (targetChannels === 1) {
          const mono = srcChannels > 1 ? 0.5 * (ch0[i]! + ch1[i]!) : ch0[i]!;
          const clamped = Math.max(-1, Math.min(1, mono));
          const int24 = clamped < 0 ? Math.round(clamped * 8388608) : Math.round(clamped * 8388607);
          bytes[offset] = int24 & 0xff;
          bytes[offset + 1] = (int24 >> 8) & 0xff;
          bytes[offset + 2] = (int24 >> 16) & 0xff;
          offset += 3;
        } else {
          const sL = Math.max(-1, Math.min(1, ch0[i]!));
          const sR = Math.max(-1, Math.min(1, ch1[i]!));
          const intL = sL < 0 ? Math.round(sL * 8388608) : Math.round(sL * 8388607);
          const intR = sR < 0 ? Math.round(sR * 8388608) : Math.round(sR * 8388607);
          bytes[offset] = intL & 0xff;
          bytes[offset + 1] = (intL >> 8) & 0xff;
          bytes[offset + 2] = (intL >> 16) & 0xff;
          bytes[offset + 3] = intR & 0xff;
          bytes[offset + 4] = (intR >> 8) & 0xff;
          bytes[offset + 5] = (intR >> 16) & 0xff;
          offset += 6;
        }
      }
    }

    options.onProgress?.(endFrame / numFrames);
    if (endFrame < numFrames) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return outBuffer;
}

/**
 * Encodes a rendered buffer into a downloadable `audio/wav` `Blob`.
 */
export async function encodeWavBlob(
  rendered: ChannelBufferLike,
  options: WavEncodeOptions = {},
): Promise<Blob> {
  const arrayBuffer = await encodeWavBuffer(rendered, options);
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Parses and validates a 44-byte RIFF/WAVE PCM header (used by automated tests
 * and diagnostic verification).
 */
export function parseWavHeader(buffer: ArrayBuffer): ParsedWavHeader {
  if (buffer.byteLength < 44) {
    throw new Error(`WAV buffer too small (${buffer.byteLength} bytes < 44 bytes).`);
  }
  const view = new DataView(buffer);
  const readAscii = (offset: number, len: number) => {
    let out = '';
    for (let i = 0; i < len; i++) {
      out += String.fromCharCode(view.getUint8(offset + i));
    }
    return out;
  };

  const riffId = readAscii(0, 4);
  const waveId = readAscii(8, 4);
  const audioFormat = view.getUint16(20, true);
  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const byteRate = view.getUint32(28, true);
  const blockAlign = view.getUint16(32, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataByteLength = view.getUint32(40, true);
  const frameCount = blockAlign > 0 ? Math.floor(dataByteLength / blockAlign) : 0;
  const durationSec = sampleRate > 0 ? frameCount / sampleRate : 0;

  return {
    riffId,
    waveId,
    audioFormat,
    numChannels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataByteLength,
    frameCount,
    durationSec,
  };
}
