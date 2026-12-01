import type { ChannelBufferLike } from '@/audio/decoder';

export type ExportFormat = 'wav' | 'mp3';
export type ExportSampleRate = 44100 | 48000;
export type WavBitDepth = 16 | 24;
export type Mp3BitrateKbps = 128 | 192 | 256 | 320;
export type ExportChannelCount = 1 | 2;

export interface ExportOptions {
  format: ExportFormat;
  sampleRate: ExportSampleRate;
  wavBitDepth: WavBitDepth;
  mp3BitrateKbps: Mp3BitrateKbps;
  channels: ExportChannelCount;
  fileName: string;
}

export type ExportStage =
  | 'idle'
  | 'loading-assets'
  | 'rendering-mix'
  | 'encoding'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ExportProgress {
  stage: ExportStage;
  /** Normalized progress fraction 0..1 across the entire export pipeline. */
  fraction: number;
  message: string;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  format: ExportFormat;
  sampleRate: ExportSampleRate;
  channels: ExportChannelCount;
  durationSec: number;
  byteSize: number;
  renderedBuffer: ChannelBufferLike;
}
