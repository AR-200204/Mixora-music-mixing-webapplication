import { Download, SlidersHorizontal, Upload, type LucideIcon } from 'lucide-react';
import { SectionHeading } from '@/components/common/SectionHeading';

interface Step {
  icon: LucideIcon;
  title: string;
  description: string;
}

const steps: Step[] = [
  {
    icon: Upload,
    title: 'Upload your songs',
    description: 'Drop in your favourite MP3 or WAV files. They stay on your device — nothing is uploaded to a server.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Edit and mix your music',
    description: 'Trim, rearrange and blend your songs with smooth transitions. Switch to Studio Mode for more control.',
  },
  {
    icon: Download,
    title: 'Export your finished mix',
    description: 'Preview the full mix, then download it as an MP3 or WAV ready to play anywhere.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="relative py-24 sm:py-32">
      <div
        className="pointer-events-none absolute inset-x-0 top-1/2 h-[420px] -translate-y-1/2 bg-gradient-to-r from-violet-700/10 via-blue-700/10 to-cyan-600/10 blur-3xl"
        aria-hidden
      />
      <div className="relative mx-auto max-w-7xl px-5 lg:px-8">
        <SectionHeading
          eyebrow="How it works"
          title="Your mix in three simple steps"
          description="No learning curve. If you can drag a file, you can make a mix."
        />

        <ol className="relative mt-16 grid gap-6 md:grid-cols-3">
          {/* Connector line (desktop) */}
          <div
            className="pointer-events-none absolute top-10 right-[16.6%] left-[16.6%] hidden h-px bg-gradient-to-r from-violet-500/60 via-blue-500/60 to-cyan-400/60 md:block"
            aria-hidden
          />
          {steps.map(({ icon: Icon, title, description }, i) => (
            <li key={title} className="relative flex flex-col items-center text-center">
              <div className="relative">
                <div className="flex size-20 items-center justify-center rounded-2xl border border-white/10 bg-ink-800 shadow-glow">
                  <Icon className="size-8 text-violet-200" aria-hidden />
                </div>
                <span className="absolute -top-2 -right-2 flex size-7 items-center justify-center rounded-full bg-brand-gradient font-display text-xs font-bold text-white ring-4 ring-ink-900">
                  {i + 1}
                </span>
              </div>
              <h3 className="mt-6 font-display text-xl font-semibold text-fg">{title}</h3>
              <p className="mt-2 max-w-xs text-sm leading-relaxed text-fg-muted">{description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
