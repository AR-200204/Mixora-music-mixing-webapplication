import { Blend, Download, Pause, Plus, SkipBack, SlidersHorizontal, Volume2 } from 'lucide-react';
import { LogoMark } from '@/components/common/Logo';
import { Waveform } from '@/components/common/Waveform';
import { cn } from '@/lib/cn';

/* ------------------------------------------------------------------ */
/*  Illustration data — a believable 3-minute mix with four tracks.    */
/*  Positions are percentages of the visible timeline.                 */
/* ------------------------------------------------------------------ */

interface PreviewClip {
  name: string;
  start: number;
  end: number;
  seed: number;
  fadeIn?: number;
  fadeOut?: number;
}

interface PreviewTrack {
  name: string;
  color: string;
  colorTo: string;
  volume: number;
  muted?: boolean;
  solo?: boolean;
  clips: PreviewClip[];
}

const tracks: PreviewTrack[] = [
  {
    name: 'Main Mix',
    color: '#a78bfa',
    colorTo: '#818cf8',
    volume: 0.82,
    clips: [
      { name: 'Sunset Drive.mp3', start: 0, end: 41, seed: 3, fadeIn: 4, fadeOut: 6 },
      { name: 'Ocean Avenue.mp3', start: 35, end: 79, seed: 8, fadeIn: 6, fadeOut: 4 },
      { name: 'Golden Hour.wav', start: 75, end: 100, seed: 14, fadeIn: 4 },
    ],
  },
  {
    name: 'Beat Layer',
    color: '#60a5fa',
    colorTo: '#3b82f6',
    volume: 0.64,
    solo: true,
    clips: [
      { name: 'Drum Loop', start: 12, end: 33, seed: 21, fadeIn: 1.5, fadeOut: 1.5 },
      { name: 'Drum Loop', start: 47, end: 70, seed: 21, fadeIn: 1.5, fadeOut: 3 },
    ],
  },
  {
    name: 'Ambience',
    color: '#22d3ee',
    colorTo: '#06b6d4',
    volume: 0.45,
    clips: [
      { name: 'Waves', start: 0, end: 27, seed: 33, fadeIn: 8 },
      { name: 'Night Pad', start: 54, end: 96, seed: 39, fadeIn: 6, fadeOut: 10 },
    ],
  },
  {
    name: 'Vocals',
    color: '#e879f9',
    colorTo: '#c084fc',
    volume: 0.71,
    muted: true,
    clips: [
      { name: 'Hook Vox', start: 21, end: 39, seed: 47, fadeOut: 2 },
      { name: 'Chorus', start: 61, end: 84, seed: 52, fadeIn: 2, fadeOut: 3 },
    ],
  },
];

const rulerMarks = ['0:00', '0:30', '1:00', '1:30', '2:00', '2:30', '3:00'];

/* ------------------------------------------------------------------ */

function ClipBlock({ clip, track }: { clip: PreviewClip; track: PreviewTrack }) {
  const width = clip.end - clip.start;
  // Fade widths are expressed as % of the timeline; convert to % of the clip.
  const fadeIn = clip.fadeIn ? (clip.fadeIn / width) * 100 : 0;
  const fadeOut = clip.fadeOut ? (clip.fadeOut / width) * 100 : 0;

  return (
    <div
      className="absolute inset-y-1.5 overflow-hidden rounded-lg border backdrop-blur-[1px]"
      style={{
        left: `${clip.start}%`,
        width: `${width}%`,
        borderColor: `${track.color}66`,
        background: `linear-gradient(180deg, ${track.color}2e, ${track.color}14)`,
      }}
    >
      <div className="flex h-4 items-center truncate px-1.5 text-[9px] font-medium text-white/80 sm:h-[18px] sm:text-[10px]">
        {clip.name}
      </div>
      <div className="absolute inset-x-1 top-4 bottom-1 sm:top-[18px]">
        <Waveform seed={clip.seed} bars={Math.max(24, Math.round(width * 2.2))} from={track.color} to={track.colorTo} />
      </div>
      {/* Fade overlays */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {fadeIn > 0 && (
          <>
            <polygon points={`0,0 ${fadeIn},0 0,100`} fill="rgb(11 13 23 / 0.55)" />
            <line x1="0" y1="100" x2={fadeIn} y2="0" stroke="white" strokeOpacity="0.5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </>
        )}
        {fadeOut > 0 && (
          <>
            <polygon points={`100,0 ${100 - fadeOut},0 100,100`} fill="rgb(11 13 23 / 0.55)" />
            <line x1={100 - fadeOut} y1="0" x2="100" y2="100" stroke="white" strokeOpacity="0.5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </>
        )}
      </svg>
    </div>
  );
}

function TrackHeader({ track }: { track: PreviewTrack }) {
  return (
    <div className="flex h-full items-center gap-2 border-b border-white/5 px-2.5 sm:px-3">
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: `linear-gradient(${track.color}, ${track.colorTo})` }} />
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-[11px] font-medium sm:text-xs', track.muted ? 'text-fg-subtle' : 'text-fg')}>
          {track.name}
        </p>
        <div className="mt-1.5 flex items-center gap-1.5">
          <Volume2 className="size-3 shrink-0 text-fg-subtle" aria-hidden />
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full" style={{ width: `${track.volume * 100}%`, background: track.color }} />
          </div>
        </div>
      </div>
      <div className="hidden gap-1 sm:flex">
        <span
          className={cn(
            'flex size-5 items-center justify-center rounded text-[9px] font-bold',
            track.muted ? 'bg-amber-400/90 text-ink-900' : 'bg-white/5 text-fg-subtle',
          )}
        >
          M
        </span>
        <span
          className={cn(
            'flex size-5 items-center justify-center rounded text-[9px] font-bold',
            track.solo ? 'bg-cyan-400/90 text-ink-900' : 'bg-white/5 text-fg-subtle',
          )}
        >
          S
        </span>
      </div>
    </div>
  );
}

function MeterBar({ delay }: { delay: string }) {
  return (
    <span className="flex h-3 w-1 items-end overflow-hidden rounded-sm bg-white/5">
      <span
        className="block h-full w-full origin-bottom animate-eq rounded-sm bg-gradient-to-t from-cyan-400 via-blue-500 to-violet-500"
        style={{ animationDelay: delay }}
      />
    </span>
  );
}

/**
 * Interface illustration of the Mixora Studio timeline for the landing page.
 * Purely visual: not interactive and hidden from assistive tech as a single image.
 */
export function TimelinePreview() {
  return (
    <div
      role="img"
      aria-label="Illustration of the Mixora editor: four tracks of colourful audio clips on a timeline with fades, a crossfade and a moving playhead."
      className="relative select-none"
    >
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-ink-850/95 shadow-[0_40px_120px_-30px_rgb(0_0_0_/_0.9)]">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-brand-gradient opacity-60" />

        {/* App bar */}
        <div className="flex h-12 items-center gap-3 border-b border-white/5 bg-ink-800/80 px-3 sm:px-4">
          <LogoMark className="size-6" />
          <div className="hidden min-w-0 sm:block">
            <p className="truncate text-xs font-semibold text-fg">Summer Road Trip Mix</p>
            <p className="flex items-center gap-1 text-[10px] text-fg-subtle">
              <span className="size-1.5 rounded-full bg-emerald-400" /> Saved locally
            </p>
          </div>

          <div className="mx-auto flex rounded-lg bg-ink-900/80 p-0.5 text-[11px] font-medium ring-1 ring-white/5">
            <span className="rounded-md px-2.5 py-1 text-fg-subtle sm:px-3">Simple</span>
            <span className="rounded-md bg-brand-gradient px-2.5 py-1 text-white shadow sm:px-3">Studio</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="hidden size-7 items-center justify-center rounded-md text-fg-muted sm:flex">
              <SkipBack className="size-3.5" />
            </span>
            <span className="flex size-8 items-center justify-center rounded-full bg-brand-gradient text-white shadow-[0_0_20px_-2px_rgb(99_102_241_/_0.8)]">
              <Pause className="size-3.5 fill-current" />
            </span>
            <span className="hidden rounded-md bg-ink-900/80 px-2 py-1 font-mono text-[11px] text-cyan-200 ring-1 ring-white/5 md:block">
              01:24.36
            </span>
            <span className="hidden items-center gap-1.5 rounded-md bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-fg ring-1 ring-white/10 lg:flex">
              <Download className="size-3.5" /> Export
            </span>
          </div>
        </div>

        {/* Editor body */}
        <div className="grid grid-cols-[112px_1fr] sm:grid-cols-[168px_1fr]">
          {/* Track headers */}
          <div className="border-r border-white/5 bg-ink-800/40">
            <div className="flex h-7 items-center justify-between border-b border-white/5 px-3 text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
              Tracks
              <Plus className="size-3" />
            </div>
            {tracks.map((track) => (
              <div key={track.name} className="h-14 sm:h-16">
                <TrackHeader track={track} />
              </div>
            ))}
          </div>

          {/* Timeline */}
          <div className="relative overflow-hidden">
            {/* Ruler */}
            <div className="relative h-7 border-b border-white/5 bg-ink-800/40">
              {rulerMarks.map((mark, i) => (
                <span
                  key={mark}
                  className="absolute top-0 flex h-full flex-col justify-between font-mono text-[9px] text-fg-subtle"
                  style={{ left: `${(i / (rulerMarks.length - 1)) * 100}%` }}
                >
                  <span className={cn('pt-1', i === rulerMarks.length - 1 ? '-translate-x-full pr-1' : 'pl-1')}>{mark}</span>
                  <span className="h-1.5 w-px bg-white/20" />
                </span>
              ))}
            </div>

            {/* Lanes */}
            {tracks.map((track) => (
              <div
                key={track.name}
                className={cn('relative h-14 border-b border-white/5 sm:h-16', track.muted && 'opacity-45')}
                style={{
                  backgroundImage:
                    'linear-gradient(90deg, rgb(255 255 255 / 0.03) 1px, transparent 1px)',
                  backgroundSize: `${100 / 12}% 100%`,
                }}
              >
                {track.clips.map((clip, i) => (
                  <ClipBlock key={`${clip.name}-${i}`} clip={clip} track={track} />
                ))}
              </div>
            ))}

            {/* Crossfade marker on the main track (overlap 35%–41%) */}
            <div
              className="pointer-events-none absolute top-7 flex h-14 items-center justify-center sm:h-16"
              style={{ left: '35%', width: '6%' }}
            >
              <span className="flex items-center gap-1 rounded-full bg-ink-900/90 px-1.5 py-0.5 text-[9px] font-semibold text-violet-200 ring-1 ring-violet-400/50">
                <Blend className="size-3" />
                <span className="hidden lg:inline">4.0s</span>
              </span>
            </div>

            {/* Playhead */}
            <div className="pointer-events-none absolute inset-y-0 w-px animate-playhead bg-cyan-300 shadow-[0_0_12px_2px_rgb(34_211_238_/_0.6)]">
              <span className="absolute -top-px -left-[5px] block size-[11px] rotate-45 rounded-[2px] bg-cyan-300" />
            </div>
          </div>
        </div>

        {/* Status bar */}
        <div className="flex h-9 items-center justify-between border-t border-white/5 bg-ink-800/60 px-3 text-[10px] text-fg-subtle sm:px-4">
          <span className="flex items-center gap-3">
            <span>4 tracks</span>
            <span className="hidden sm:inline">9 clips</span>
            <span className="hidden sm:inline">44.1 kHz</span>
          </span>
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="size-3" aria-hidden />
            <span className="hidden sm:inline">Master</span>
            <span className="flex items-end gap-0.5">
              {['0s', '.15s', '.3s', '.45s', '.1s', '.25s', '.4s', '.05s'].map((d) => (
                <MeterBar key={d} delay={d} />
              ))}
            </span>
          </span>
        </div>
      </div>

      {/* Floating callouts (desktop) */}
      <div className="absolute top-24 -right-6 hidden animate-float rounded-xl border border-white/10 bg-ink-800/90 p-3 shadow-2xl backdrop-blur-xl xl:block">
        <p className="flex items-center gap-2 text-xs font-semibold text-fg">
          <span className="flex size-6 items-center justify-center rounded-md bg-violet-500/20 text-violet-200">
            <Blend className="size-3.5" />
          </span>
          Smooth crossfade
        </p>
        <svg viewBox="0 0 120 36" className="mt-2 h-9 w-32" aria-hidden>
          <path d="M2 34 C 40 34, 70 2, 118 2" fill="none" stroke="#22d3ee" strokeWidth="2" />
          <path d="M2 2 C 50 2, 80 34, 118 34" fill="none" stroke="#a78bfa" strokeWidth="2" />
        </svg>
      </div>

      <div className="absolute -bottom-6 -left-6 hidden animate-float rounded-xl border border-white/10 bg-ink-800/90 px-3 py-2.5 shadow-2xl backdrop-blur-xl [animation-delay:1.5s] xl:block">
        <p className="flex items-center gap-2 text-xs font-semibold text-fg">
          <span className="flex size-6 items-center justify-center rounded-md bg-cyan-400/15 text-cyan-200">
            <Download className="size-3.5" />
          </span>
          Export as MP3 or WAV
        </p>
      </div>
    </div>
  );
}
