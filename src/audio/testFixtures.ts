/**
 * Generates deterministic, valid PCM WAV and synthetic MP3 test buffers/files
 * for automated unit tests and browser testing.
 */

export interface SineWavOptions {
  durationSec?: number;
  sampleRate?: number;
  frequencyHz?: number;
  channels?: 1 | 2;
  /** Optional amplitude envelope function (0..1) over normalized time t in [0, 1]. */
  envelope?: (tNormalized: number) => number;
}

/**
 * Builds a valid 16-bit PCM WAV `ArrayBuffer` containing a synthesized sine wave.
 */
export function createSineWavArrayBuffer(options: SineWavOptions = {}): ArrayBuffer {
  const durationSec = options.durationSec ?? 1.5;
  const sampleRate = options.sampleRate ?? 44100;
  const frequencyHz = options.frequencyHz ?? 440;
  const channels = options.channels ?? 2;
  const numFrames = Math.max(1, Math.floor(durationSec * sampleRate));
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF chunk descriptor
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');

  // fmt sub-chunk
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample = 16

  // data sub-chunk
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const t = i / sampleRate;
    const tNorm = numFrames > 1 ? i / (numFrames - 1) : 0;
    const env = options.envelope ? options.envelope(tNorm) : 0.8;
    const sampleFloat = Math.sin(2 * Math.PI * frequencyHz * t) * env;
    const pcm16 = Math.max(-32768, Math.min(32767, Math.round(sampleFloat * 32767)));
    for (let c = 0; c < channels; c++) {
      view.setInt16(offset, pcm16, true);
      offset += 2;
    }
  }

  return buffer;
}

export interface RhythmicBeatOptions {
  bpm: number;
  durationSec?: number;
  sampleRate?: number;
  firstBeatOffsetSec?: number;
  channels?: 1 | 2;
}

/**
 * Generates a realistic synthetic kick/click rhythmic PCM Float32 channel array
 * at an exact `bpm` and `firstBeatOffsetSec` for testing BPM & beat detection.
 */
export function createRhythmicBeatSamples(options: RhythmicBeatOptions): Float32Array {
  const sampleRate = options.sampleRate ?? 44100;
  const durationSec = options.durationSec ?? 8.0;
  const firstBeatOffsetSec = options.firstBeatOffsetSec ?? 0;
  const numFrames = Math.max(1, Math.floor(durationSec * sampleRate));
  const samples = new Float32Array(numFrames);

  const periodSec = 60 / options.bpm;
  const hitDurationSec = 0.065; // 65 ms punchy kick/click transient

  for (let beatTime = firstBeatOffsetSec; beatTime < durationSec; beatTime += periodSec) {
    const startFrame = Math.floor(beatTime * sampleRate);
    const hitFrames = Math.floor(hitDurationSec * sampleRate);
    for (let i = 0; i < hitFrames; i++) {
      const idx = startFrame + i;
      if (idx >= numFrames) break;
      const t = i / sampleRate;
      const env = Math.exp(-t * 55);
      // Pitch-swept kick (150 Hz -> 55 Hz) + crisp click transient
      const freq = 55 + 95 * Math.exp(-t * 35);
      const kick = Math.sin(2 * Math.PI * freq * t) * env * 0.9;
      samples[idx] = Math.max(-1, Math.min(1, samples[idx]! + kick));
    }
  }

  return samples;
}

/**
 * Wraps a mono `Float32Array` into a valid 16-bit PCM WAV `ArrayBuffer`.
 */
export function encodeSamplesToWavArrayBuffer(
  samples: Float32Array,
  sampleRate = 44100,
  channels: 1 | 2 = 1,
): ArrayBuffer {
  const numFrames = samples.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const pcm16 = Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767)));
    for (let c = 0; c < channels; c++) {
      view.setInt16(offset, pcm16, true);
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Builds a minimal valid-header MP3 `ArrayBuffer` (ID3v2 tag + MPEG Layer III frames)
 * for unit tests that stub or inspect MP3 header validation.
 */
export function createMockMp3HeaderArrayBuffer(frameCount = 40): ArrayBuffer {
  // ID3v2 header (10 bytes) + N * 417-byte MPEG-1 Layer 3 128kbps 44.1kHz frames
  const frameSize = 417;
  const totalSize = 10 + frameCount * frameSize;
  const buffer = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(buffer);

  // 'ID3' v2.3.0 with 0 tag size
  bytes[0] = 0x49; // I
  bytes[1] = 0x44; // D
  bytes[2] = 0x33; // 3
  bytes[3] = 0x03;
  bytes[4] = 0x00;

  for (let f = 0; f < frameCount; f++) {
    const base = 10 + f * frameSize;
    bytes[base] = 0xff;
    bytes[base + 1] = 0xfb; // MPEG-1 Layer 3 sync
    bytes[base + 2] = 0x90; // 128 kbps, 44100 Hz
    bytes[base + 3] = 0x00;
  }

  return buffer;
}
