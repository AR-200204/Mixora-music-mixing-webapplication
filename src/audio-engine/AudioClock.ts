/**
 * Maps timeline positions to AudioContext time.
 *
 * The only source of truth for "where are we" during playback is
 * `AudioContext.currentTime` (a sample-accurate hardware clock). JavaScript
 * timers are never used to measure audio time.
 */
export class AudioClock {
  private anchorContextTime = 0;
  private anchorPosition = 0;
  private running = false;

  constructor(private readonly now: () => number) {}

  /**
   * Starts the clock so that timeline `position` occurs at context time `atContextTime`
   * (normally `currentTime + a small safety lead`).
   */
  start(position: number, atContextTime: number): void {
    this.anchorPosition = Math.max(0, position);
    this.anchorContextTime = atContextTime;
    this.running = true;
  }

  /** Freezes the clock and returns the position it stopped at. */
  pause(): number {
    const position = this.getPosition();
    this.running = false;
    this.anchorPosition = position;
    return position;
  }

  /** Sets the position while stopped/paused. */
  setPosition(position: number): void {
    this.anchorPosition = Math.max(0, position);
    if (this.running) this.anchorContextTime = this.now();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /**
   * Current timeline position. During the start lead-in (before the anchor
   * time is reached) the position stays at the anchor rather than going backwards.
   */
  getPosition(): number {
    if (!this.running) return this.anchorPosition;
    return this.anchorPosition + Math.max(0, this.now() - this.anchorContextTime);
  }

  /** Context time at which timeline `position` will be (or was) heard. */
  timelineToContextTime(position: number): number {
    return this.anchorContextTime + (position - this.anchorPosition);
  }

  /** Timeline position corresponding to a given context time. */
  contextToTimelineTime(contextTime: number): number {
    return this.anchorPosition + (contextTime - this.anchorContextTime);
  }
}
