import { ArrowRight, Gauge, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import { SectionHeading } from '@/components/common/SectionHeading';
import { ButtonLink } from '@/components/common/Button';

const principles = [
  {
    icon: ShieldCheck,
    title: 'Private by design',
    text: 'Your audio never leaves your computer. Projects are stored locally in your browser.',
  },
  {
    icon: Gauge,
    title: 'Fast and lightweight',
    text: 'No downloads or installs. Open Mixora in a modern browser and start mixing straight away.',
  },
  {
    icon: Wand2,
    title: 'Grows with you',
    text: 'Begin in Simple Mode, switch to Studio Mode any time — your edits always carry over.',
  },
];

export function About() {
  return (
    <section id="about" className="relative py-24 sm:py-32">
      <div className="mx-auto grid max-w-7xl items-center gap-14 px-5 lg:grid-cols-2 lg:px-8">
        <div>
          <SectionHeading
            align="left"
            eyebrow="About Mixora"
            title={
              <>
                Music editing made for <span className="text-gradient">everyone</span>
              </>
            }
            description="Mixora was created for people who love music but don't want to learn complicated studio software. Whether you're preparing a party playlist, a wedding entrance or a workout soundtrack, Mixora helps you turn songs into a seamless mix."
          />
          <ul className="mt-10 space-y-5">
            {principles.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-cyan-300 ring-1 ring-white/10">
                  <Icon className="size-5" aria-hidden />
                </div>
                <div>
                  <h3 className="font-semibold text-fg">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-fg-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Two modes comparison */}
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="panel p-6">
            <span className="inline-flex items-center gap-2 rounded-full bg-cyan-400/10 px-3 py-1 text-xs font-semibold text-cyan-200 ring-1 ring-cyan-300/20">
              <Sparkles className="size-3.5" /> Simple Mode
            </span>
            <p className="mt-4 font-display text-lg font-semibold text-fg">For beginners</p>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-muted">
              {['Arrange songs in order', 'Trim and split clips', 'One-click crossfades', 'Fast MP3/WAV export'].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-cyan-300" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="panel relative overflow-hidden p-6 sm:translate-y-8">
            <div className="pointer-events-none absolute -top-20 -right-20 size-48 rounded-full bg-violet-600/20 blur-3xl" />
            <span className="relative inline-flex items-center gap-2 rounded-full bg-violet-500/15 px-3 py-1 text-xs font-semibold text-violet-200 ring-1 ring-violet-400/25">
              <Sparkles className="size-3.5" /> Studio Mode
            </span>
            <p className="relative mt-4 font-display text-lg font-semibold text-fg">For advanced users</p>
            <ul className="relative mt-4 space-y-2.5 text-sm text-fg-muted">
              {['Multiple tracks & overlaps', 'Mute, solo and pan', 'EQ, reverb and delay', 'Precise timeline editing'].map(
                (t) => (
                  <li key={t} className="flex items-center gap-2">
                    <span className="size-1.5 rounded-full bg-violet-300" /> {t}
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>
      </div>

      {/* CTA banner */}
      <div className="mx-auto mt-28 max-w-7xl px-5 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-ink-800 px-8 py-14 text-center sm:px-16">
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-violet-600/25 via-blue-600/15 to-cyan-500/20" />
          <div className="grid-backdrop pointer-events-none absolute inset-0" />
          <div className="relative">
            <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
              Ready to create your first mix?
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-fg-muted">
              It's free, it runs in your browser and your music stays yours.
            </p>
            <ButtonLink
              to="/dashboard"
              size="lg"
              className="mt-8"
              rightIcon={<ArrowRight className="size-5 transition group-hover:translate-x-0.5" />}
            >
              Start Creating
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
