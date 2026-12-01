import { ArrowRight, HardDrive, Sparkles, UserX, Zap } from 'lucide-react';
import { ButtonLink, buttonClasses } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { TimelinePreview } from './TimelinePreview';

const highlights = [
  { icon: UserX, label: 'No account needed' },
  { icon: HardDrive, label: 'Files stay on your device' },
  { icon: Zap, label: 'Runs in your browser' },
];

export function Hero() {
  return (
    <section className="relative overflow-hidden pt-32 pb-20 sm:pt-40 lg:pb-28">
      {/* Background atmosphere */}
      <div className="grid-backdrop pointer-events-none absolute inset-0" aria-hidden />
      <div
        className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-gradient-to-r from-violet-600/25 via-blue-600/20 to-cyan-500/15 blur-3xl"
        aria-hidden
      />

      <div className="relative mx-auto max-w-7xl px-5 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <div className="animate-fade-up">
            <Badge tone="violet" icon={<Sparkles className="size-3.5" />}>
              Your Music. Your Mix. Your Creativity.
            </Badge>
          </div>

          <h1 className="mt-6 animate-fade-up font-display text-4xl leading-[1.08] font-semibold tracking-tight text-fg [animation-delay:80ms] sm:text-6xl lg:text-7xl">
            Create Your Own <span className="text-gradient">Music Mix</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl animate-fade-up text-lg leading-relaxed text-fg-muted [animation-delay:160ms] sm:text-xl">
            Bring your favourite songs together. Trim, arrange, mix and create your own music without complicated
            editing software.
          </p>

          <div className="mt-10 flex animate-fade-up flex-col items-center justify-center gap-3 [animation-delay:240ms] sm:flex-row">
            <ButtonLink
              to="/dashboard"
              size="lg"
              rightIcon={<ArrowRight className="size-5 transition group-hover:translate-x-0.5" />}
            >
              Start Creating
            </ButtonLink>
            <a href="#features" className={buttonClasses({ variant: 'secondary', size: 'lg' })}>
              Explore Features
            </a>
          </div>

          <ul className="mt-8 flex animate-fade-up flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-fg-subtle [animation-delay:320ms]">
            {highlights.map(({ icon: Icon, label }) => (
              <li key={label} className="inline-flex items-center gap-2">
                <Icon className="size-4 text-cyan-300/80" aria-hidden />
                {label}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative mx-auto mt-16 max-w-6xl animate-fade-up [animation-delay:400ms] sm:mt-20">
          <div
            className="pointer-events-none absolute -inset-x-10 -inset-y-8 rounded-[40px] bg-gradient-to-r from-violet-600/20 via-blue-600/15 to-cyan-500/20 blur-3xl"
            aria-hidden
          />
          <TimelinePreview />
        </div>
      </div>
    </section>
  );
}
