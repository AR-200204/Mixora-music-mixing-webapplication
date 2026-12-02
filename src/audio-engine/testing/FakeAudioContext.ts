/**
 * Minimal, deterministic Web Audio API fake for unit tests.
 *
 * - `currentTime` only moves when the test calls `advance()`.
 * - AudioParams record automation events and can evaluate their value at any
 *   time (setValueAtTime, linearRampToValueAtTime, setTargetAtTime,
 *   cancelScheduledValues, cancelAndHoldAtTime), so tests assert real gain values.
 * - Buffer sources record start/stop calls and fire `onended` when time passes
 *   their end (or stop) time.
 * - `decodeAudioData` reads a JSON descriptor from the blob bytes:
 *   `{"duration": 4, "channels": 2}`; anything else rejects as corrupted.
 *
 * Real Web Audio behaviour is verified separately in the browser
 * (see the /dev/audio-engine diagnostics page).
 */

type AutomationEvent =
  | { type: 'set'; time: number; value: number }
  | { type: 'linear'; time: number; value: number }
  | { type: 'target'; time: number; value: number; tau: number };

export class FakeAudioParam {
  events: AutomationEvent[] = [];
  private baseValue: number;

  constructor(
    private readonly ctx: FakeAudioContext,
    defaultValue: number,
  ) {
    this.baseValue = defaultValue;
  }

  get value(): number {
    return this.valueAtTime(this.ctx.currentTime);
  }

  set value(v: number) {
    this.baseValue = v;
    this.events = [];
  }

  setValueAtTime(value: number, time: number) {
    this.insert({ type: 'set', time, value });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number) {
    this.insert({ type: 'linear', time, value });
    return this;
  }

  setTargetAtTime(value: number, time: number, tau: number) {
    this.insert({ type: 'target', time, value, tau });
    return this;
  }

  cancelScheduledValues(time: number) {
    this.events = this.events.filter((e) => e.time < time);
    return this;
  }

  cancelAndHoldAtTime(time: number) {
    const held = this.valueAtTime(time);
    this.events = this.events.filter((e) => e.time < time);
    this.insert({ type: 'set', time, value: held });
    return this;
  }

  /** Evaluates the automation timeline at `time` (simplified Web Audio semantics). */
  valueAtTime(time: number): number {
    let value = this.baseValue;
    let prevTime = 0;
    let prevValue = this.baseValue;
    for (let i = 0; i < this.events.length; i++) {
      const e = this.events[i]!;
      if (e.type === 'linear') {
        if (time >= e.time) {
          value = e.value;
          prevTime = e.time;
          prevValue = e.value;
          continue;
        }
        if (time > prevTime) {
          const span = e.time - prevTime;
          value = span <= 0 ? e.value : prevValue + ((e.value - prevValue) * (time - prevTime)) / span;
        }
        return value;
      }
      if (e.time > time) return value;
      if (e.type === 'set') {
        value = e.value;
      } else {
        const next = this.events[i + 1];
        const until = next && next.time <= time ? next.time : time;
        value = e.value + (prevValue - e.value) * Math.exp(-(until - e.time) / e.tau);
      }
      prevTime = e.time;
      prevValue = value;
    }
    return value;
  }

  private insert(event: AutomationEvent) {
    this.events.push(event);
    this.events.sort((a, b) => a.time - b.time);
  }
}

export class FakeAudioNode {
  connections: FakeAudioNode[] = [];
  disconnected = false;
  constructor(
    readonly ctx: FakeAudioContext,
    readonly kind: string,
  ) {}
  connect<T extends FakeAudioNode>(destination: T): T {
    this.connections.push(destination);
    this.disconnected = false;
    return destination;
  }
  disconnect() {
    this.connections = [];
    this.disconnected = true;
  }
}

export class FakeGainNode extends FakeAudioNode {
  readonly gain: FakeAudioParam;
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'gain');
    this.gain = new FakeAudioParam(ctx, 1);
  }
}

export class FakeAnalyserNode extends FakeAudioNode {
  fftSize = 2048;
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'analyser');
  }
  getFloatTimeDomainData(array: Float32Array) {
    array.fill(0);
  }
}

export class FakeBiquadFilterNode extends FakeAudioNode {
  type: BiquadFilterType = 'lowshelf';
  readonly frequency: FakeAudioParam;
  readonly Q: FakeAudioParam;
  readonly gain: FakeAudioParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'biquadFilter');
    this.frequency = new FakeAudioParam(ctx, 350);
    this.Q = new FakeAudioParam(ctx, 1);
    this.gain = new FakeAudioParam(ctx, 0);
  }
}

export class FakeDelayNode extends FakeAudioNode {
  readonly delayTime: FakeAudioParam;
  readonly maxDelayTime: number;

  constructor(ctx: FakeAudioContext, maxDelayTime = 1) {
    super(ctx, 'delay');
    this.maxDelayTime = maxDelayTime;
    this.delayTime = new FakeAudioParam(ctx, 0);
  }
}

export class FakeConvolverNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  normalize = true;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'convolver');
  }
}

export class FakeStereoPannerNode extends FakeAudioNode {
  readonly pan: FakeAudioParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'stereoPanner');
    this.pan = new FakeAudioParam(ctx, 0);
  }
}

export class FakeAudioBuffer {
  readonly length: number;
  private readonly channelsData: Float32Array[];

  constructor(
    readonly duration: number,
    readonly numberOfChannels: number,
    readonly sampleRate: number,
    lengthOverride?: number,
    fillAmplitude = 0.5,
  ) {
    this.length = lengthOverride ?? Math.max(1, Math.round(duration * sampleRate));
    this.channelsData = Array.from(
      { length: Math.max(1, numberOfChannels) },
      () => {
        const arr = new Float32Array(this.length);
        if (fillAmplitude !== 0) {
          for (let i = 0; i < this.length; i++) {
            arr[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * fillAmplitude;
          }
        }
        return arr;
      },
    );
  }
  getChannelData(channel = 0): Float32Array {
    return this.channelsData[channel] ?? this.channelsData[0]!;
  }
}

export class FakeBufferSourceNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  readonly playbackRate: FakeAudioParam;
  onended: (() => void) | null = null;
  startArgs: { when: number; offset: number; duration: number } | null = null;
  stopTime: number | null = null;
  ended = false;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'bufferSource');
    this.playbackRate = new FakeAudioParam(ctx, 1);
    ctx.sources.push(this);
  }

  start(when = 0, offset = 0, duration?: number) {
    if (this.startArgs) throw new Error('InvalidStateError: start() called twice');
    this.startArgs = { when, offset, duration: duration ?? (this.buffer?.duration ?? 0) - offset };
  }

  stop(when = 0) {
    if (!this.startArgs) throw new Error('InvalidStateError: stop() before start()');
    this.stopTime = this.stopTime === null ? when : Math.min(this.stopTime, when);
  }

  /** Time at which this source stops producing sound. */
  get endTime(): number {
    if (!this.startArgs) return Infinity;
    const rate = Math.max(0.01, this.playbackRate.value);
    const natural = this.startArgs.when + this.startArgs.duration / rate;
    return this.stopTime === null ? natural : Math.min(natural, Math.max(this.stopTime, 0));
  }

  /** True if the source is producing audio at context time `t`. */
  isAudibleAt(t: number): boolean {
    if (!this.startArgs || this.ended) return false;
    return t >= this.startArgs.when && t < this.endTime;
  }
}

export class FakeAudioContext {
  currentTime = 0;
  sampleRate = 48000;
  state: AudioContextState = 'suspended';
  outputLatency = 0;
  baseLatency = 0;
  onstatechange: (() => void) | null = null;
  readonly destination = new FakeAudioNode(this, 'destination');
  readonly sources: FakeBufferSourceNode[] = [];
  readonly gains: FakeGainNode[] = [];
  readonly biquadFilters: FakeBiquadFilterNode[] = [];
  readonly delays: FakeDelayNode[] = [];
  readonly convolvers: FakeConvolverNode[] = [];
  readonly panners: FakeStereoPannerNode[] = [];
  decodeCalls = 0;

  createGain() {
    const node = new FakeGainNode(this);
    this.gains.push(node);
    return node;
  }

  createBufferSource() {
    return new FakeBufferSourceNode(this);
  }

  createAnalyser() {
    return new FakeAnalyserNode(this);
  }

  createBiquadFilter() {
    const node = new FakeBiquadFilterNode(this);
    this.biquadFilters.push(node);
    return node;
  }

  createDelay(maxDelayTime = 1) {
    const node = new FakeDelayNode(this, maxDelayTime);
    this.delays.push(node);
    return node;
  }

  createConvolver() {
    const node = new FakeConvolverNode(this);
    this.convolvers.push(node);
    return node;
  }

  createStereoPanner() {
    const node = new FakeStereoPannerNode(this);
    this.panners.push(node);
    return node;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
    return new FakeAudioBuffer(length / sampleRate, numberOfChannels, sampleRate, length, 0);
  }

  /**
   * Simulates `OfflineAudioContext.startRendering()` by synthesizing the mixed output
   * across all scheduled `FakeBufferSourceNode`s and their connected gain/effect chains.
   */
  async startRendering(): Promise<FakeAudioBuffer> {
    const outChannels = this.offlineChannels;
    const outLength = this.offlineLength;
    const outBuffer = new FakeAudioBuffer(
      outLength / this.sampleRate,
      outChannels,
      this.sampleRate,
      outLength,
      0,
    );

    // Walk every scheduled source -> clip gain -> track chain -> master chain -> destination
    for (const src of this.sources) {
      if (!src.startArgs || !src.buffer) continue;
      const { when, offset, duration } = src.startArgs;
      const clipGainNode = src.connections.find((n): n is FakeGainNode => n instanceof FakeGainNode);
      if (!clipGainNode) continue;

      // Trace downstream gain nodes (e.g. track output gain and master gain)
      const downstreamGains: FakeGainNode[] = [];
      const visited = new Set<FakeAudioNode>();
      const queue: FakeAudioNode[] = [...clipGainNode.connections];
      while (queue.length > 0) {
        const node = queue.shift()!;
        if (visited.has(node)) continue;
        visited.add(node);
        if (node instanceof FakeGainNode) {
          downstreamGains.push(node);
        }
        for (const next of node.connections) {
          queue.push(next);
        }
      }

      const startFrame = Math.max(0, Math.floor(when * this.sampleRate));
      const endFrame = Math.min(outLength, Math.floor((when + duration) * this.sampleRate));
      const srcOffsetFrames = Math.floor(offset * this.sampleRate);

      for (let f = startFrame; f < endFrame; f++) {
        const t = f / this.sampleRate;
        const clipGain = clipGainNode.gain.valueAtTime(t);
        let busGain = 1;
        // Multiply by track outputGain and masterGain (skip internal dry/wet/feedback branches)
        for (const g of downstreamGains) {
          if (
            g.connections.some((c) => c === this.destination || c.kind === 'analyser') ||
            g.connections.some((c) => c.kind === 'biquadFilter')
          ) {
            busGain *= g.gain.valueAtTime(t);
          }
        }
        const totalGain = clipGain * busGain;
        if (totalGain === 0) continue;

        const srcFrame = srcOffsetFrames + (f - startFrame);
        if (srcFrame < 0 || srcFrame >= src.buffer.length) continue;

        for (let ch = 0; ch < outChannels; ch++) {
          const srcCh = Math.min(ch, src.buffer.numberOfChannels - 1);
          outBuffer.getChannelData(ch)[f]! += src.buffer.getChannelData(srcCh)[srcFrame]! * totalGain;
        }
      }
    }

    this.currentTime = outLength / this.sampleRate;
    return outBuffer;
  }

  offlineChannels = 2;
  offlineLength = 48000;

  constructor(numberOfChannels = 2, length = 48000, sampleRate = 48000) {
    this.offlineChannels = numberOfChannels;
    this.offlineLength = length;
    this.sampleRate = sampleRate;
  }

  async decodeAudioData(data: ArrayBuffer): Promise<FakeAudioBuffer> {
    this.decodeCalls++;
    const text = new TextDecoder().decode(data);
    let descriptor: { duration?: number; channels?: number };
    try {
      descriptor = JSON.parse(text) as { duration?: number; channels?: number };
    } catch {
      throw new Error('EncodingError: Unable to decode audio data');
    }
    if (!descriptor.duration || descriptor.duration <= 0) throw new Error('EncodingError: Unable to decode audio data');
    return new FakeAudioBuffer(descriptor.duration, descriptor.channels ?? 2, this.sampleRate);
  }

  async resume() {
    this.state = 'running';
    this.onstatechange?.();
  }

  async close() {
    this.state = 'closed';
  }

  /** Advances the clock and fires `onended` for sources that finished. */
  advance(seconds: number) {
    this.currentTime += seconds;
    for (const source of this.sources) {
      if (!source.ended && source.startArgs && source.endTime <= this.currentTime) {
        source.ended = true;
        source.onended?.();
      }
    }
  }

  /** Sources audible at the current time. */
  audibleSources(at = this.currentTime): FakeBufferSourceNode[] {
    return this.sources.filter((s) => s.isAudibleAt(at));
  }
}

/** Blob whose bytes `FakeAudioContext.decodeAudioData` decodes to a buffer of `duration` seconds. */
export function fakeAudioBlob(duration: number, channels = 2): Blob {
  return new Blob([JSON.stringify({ duration, channels })], { type: 'audio/wav' });
}
