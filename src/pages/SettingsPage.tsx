import { Gauge, HardDrive, Palette, Settings } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { Badge } from '@/components/common/Badge';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

const upcoming = [
  { icon: Gauge, title: 'Audio', text: 'Default export format, sample rate and quality.' },
  { icon: HardDrive, title: 'Storage', text: 'See how much browser storage your projects use.' },
  { icon: Palette, title: 'Appearance', text: 'Interface density and accent preferences.' },
];

/** Visual placeholder — settings are implemented in a later milestone. */
export function SettingsPage() {
  useDocumentTitle('Settings');
  return (
    <>
      <PageHeader title="Settings" description="Personalise how Mixora works for you." actions={<Badge tone="violet">Coming soon</Badge>} />

      <div className="mt-8 panel flex items-center gap-4 p-6">
        <div className="flex size-12 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200 ring-1 ring-violet-400/20">
          <Settings className="size-6" />
        </div>
        <div>
          <p className="font-semibold text-fg">Settings aren't available yet</p>
          <p className="mt-1 text-sm text-fg-muted">These options will be added as the editor is built.</p>
        </div>
      </div>

      <ul className="mt-6 grid gap-5 md:grid-cols-3">
        {upcoming.map(({ icon: Icon, title, text }) => (
          <li key={title} className="panel p-5 opacity-70">
            <Icon className="size-5 text-cyan-300" aria-hidden />
            <p className="mt-4 font-semibold text-fg">{title}</p>
            <p className="mt-1 text-sm text-fg-muted">{text}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
