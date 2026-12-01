import { Blend, Download, Layers, MousePointerClick, Scissors, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { SectionHeading } from '@/components/common/SectionHeading';
import { Badge } from '@/components/common/Badge';
import { cn } from '@/lib/cn';

interface Feature {
  icon: LucideIcon;
  title: string;
  description: string;
  mode: 'Simple & Studio' | 'Studio Mode';
  iconClass: string;
}

const features: Feature[] = [
  {
    icon: Scissors,
    title: 'Easy Audio Editing',
    description: 'Trim the parts you love, split songs in two and remove the rest — no editing experience required.',
    mode: 'Simple & Studio',
    iconClass: 'from-violet-500/25 to-violet-500/5 text-violet-200',
  },
  {
    icon: MousePointerClick,
    title: 'Drag and Drop Timeline',
    description: 'Arrange your songs by simply dragging them into place. See every clip as a clear, colourful waveform.',
    mode: 'Simple & Studio',
    iconClass: 'from-blue-500/25 to-blue-500/5 text-blue-200',
  },
  {
    icon: Blend,
    title: 'Smooth Transitions',
    description: 'Add fade-ins, fade-outs and crossfades so one song flows naturally into the next.',
    mode: 'Simple & Studio',
    iconClass: 'from-cyan-400/25 to-cyan-400/5 text-cyan-200',
  },
  {
    icon: Layers,
    title: 'Multiple Audio Tracks',
    description: 'Layer beats, vocals and ambience on separate tracks and overlap clips for richer mixes.',
    mode: 'Studio Mode',
    iconClass: 'from-fuchsia-500/25 to-fuchsia-500/5 text-fuchsia-200',
  },
  {
    icon: SlidersHorizontal,
    title: 'Professional Audio Controls',
    description: 'Fine-tune volume, pan, mute and solo, and shape your sound with EQ, reverb and delay.',
    mode: 'Studio Mode',
    iconClass: 'from-indigo-500/25 to-indigo-500/5 text-indigo-200',
  },
  {
    icon: Download,
    title: 'Export Your Music',
    description: 'Render your finished mix and download it as a high-quality MP3 or lossless WAV file.',
    mode: 'Simple & Studio',
    iconClass: 'from-sky-400/25 to-sky-400/5 text-sky-200',
  },
];

export function Features() {
  return (
    <section id="features" className="relative py-24 sm:py-32">
      <div className="mx-auto max-w-7xl px-5 lg:px-8">
        <SectionHeading
          eyebrow="Features"
          title={
            <>
              Everything you need to <span className="text-gradient">mix with confidence</span>
            </>
          }
          description="Start simple and grow into advanced tools. Mixora keeps the essentials easy and the powerful controls within reach."
        />

        <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, description, mode, iconClass }) => (
            <article
              key={title}
              className="group panel relative overflow-hidden p-6 transition duration-300 hover:-translate-y-1 hover:border-violet-400/25 hover:shadow-glow"
            >
              <div className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full bg-violet-500/0 blur-3xl transition duration-500 group-hover:bg-violet-500/15" />
              <div className="flex items-start justify-between gap-4">
                <div
                  className={cn(
                    'flex size-12 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-white/10',
                    iconClass,
                  )}
                >
                  <Icon className="size-6" aria-hidden />
                </div>
                <Badge tone={mode === 'Studio Mode' ? 'blue' : 'neutral'}>{mode}</Badge>
              </div>
              <h3 className="mt-6 font-display text-lg font-semibold text-fg">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-muted">{description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
