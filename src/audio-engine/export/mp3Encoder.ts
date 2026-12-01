import { Mp3Encoder } from '@breezystack/lamejs';
import type { ChannelBufferLike } from '@/audio/decoder';
import type { ExportChannelCount, ExportSampleRate, Mp3BitrateKbps } from './types';

/**
 * Third-Party Licensing Notice:
 * MP3 encoding in Mixora uses `@breezystack/lamejs` (a JavaScript port of the
 * LAME MP3 encoder, licensed under the GNU Lesser General Public License v3 / LGPL-3.0).
 */
export const MP3_ENCODER_LICENSE_NOTICE =
  'MP3 encoding powered by lamejs (@breezystack/lamejs, LAME MP3 Encoder port, licensed under LGPL-3.0).';

export interface Mp3EncodeOptions {
  bitrateKbps?: Mp3BitrateKbps;
  channels?: ExportChannelCount;
  sampleRate?: ExportSampleRate;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

const MP3_FRAME_SAMPLES = 1152;
const YIELD_EVERY_BLOCKS = 32;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Export was cancelled by the user.');
    err.name = 'AbortError';
    throw err;
  }
}

function floatToInt16Chunk(
  source: Float32Array,
  start: number,
  length: number,
  target: Int16Array,
): Int16Array {
  const slice = length === target.length ? target : target.subarray(0, length);
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, source[start + i]!));
    slice[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return slice;
}

/**
 * Encodes a rendered `AudioBuffer` (or `ChannelBufferLike`) into an MPEG-1 Layer III
 * (`audio/mpeg` / `.mp3`) `Blob` at 128, 192, 256, or 320 kbps CBR.
 */
export async function encodeMp3Blob(
  rendered: ChannelBufferLike,
  options: Mp3EncodeOptions = {},
): Promise<Blob> {
  throwIfAborted(options.signal);

  const bitrateKbps: Mp3BitrateKbps = options.bitrateKbps ?? 192;
  const targetChannels: ExportChannelCount =
    options.channels ?? (rendered.numberOfChannels >= 2 ? 2 : 1);
  const sampleRate = options.sampleRate ?? rendered.sampleRate;
  const numFrames = Math.max(0, rendered.length);

  const encoder = new Mp3Encoder(targetChannels, sampleRate, bitrateKbps);
  const chunks: Uint8Array[] = [];

  if (numFrames === 0) {
    const flushed = encoder.flush();
    if (flushed.length > 0) chunks.push(new Uint8Array(flushed));
    options.onProgress?.(1);
    return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
  }

  const srcChannels = Math.max(1, rendered.numberOfChannels);
  const ch0 = rendered.getChannelData(0);
  const ch1 = srcChannels > 1 ? rendered.getChannelData(1) : ch0;

  const leftScratch = new Int16Array(MP3_FRAME_SAMPLES);
  const rightScratch = new Int16Array(MP3_FRAME_SAMPLES);

  let blockCounter = 0;
  for (let pos = 0; pos < numFrames; pos += MP3_FRAME_SAMPLES) {
    throwIfAborted(options.signal);
    const count = Math.min(MP3_FRAME_SAMPLES, numFrames - pos);

    let encodedBlock: Uint8Array;
    if (targetChannels === 1) {
      if (srcChannels > 1) {
        const slice = count === leftScratch.length ? leftScratch : leftScratch.subarray(0, count);
        for (let i = 0; i < count; i++) {
          const mono = 0.5 * (ch0[pos + i]! + ch1[pos + i]!);
          const s = Math.max(-1, Math.min(1, mono));
          slice[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        }
        encodedBlock = encoder.encodeBuffer(slice);
      } else {
        const leftBlock = floatToInt16Chunk(ch0, pos, count, leftScratch);
        encodedBlock = encoder.encodeBuffer(leftBlock);
      }
    } else {
      const leftBlock = floatToInt16Chunk(ch0, pos, count, leftScratch);
      const rightBlock = floatToInt16Chunk(ch1, pos, count, rightScratch);
      encodedBlock = encoder.encodeBuffer(leftBlock, rightBlock);
    }

    if (encodedBlock.length > 0) {
      chunks.push(new Uint8Array(encodedBlock));
    }

    blockCounter++;
    if (blockCounter % YIELD_EVERY_BLOCKS === 0 || pos + count >= numFrames) {
      options.onProgress?.(Math.min(0.98, (pos + count) / numFrames));
      if (pos + count < numFrames) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  throwIfAborted(options.signal);
  const finalFlush = encoder.flush();
  if (finalFlush.length > 0) {
    chunks.push(new Uint8Array(finalFlush));
  }
  options.onProgress?.(1);

  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}
