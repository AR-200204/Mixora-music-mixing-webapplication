import { FolderOpen, Globe, House, Plus, Settings, X } from 'lucide-react';
import { Link, NavLink } from 'react-router';
import { Logo } from '@/components/common/Logo';
import { Button } from '@/components/common/Button';
import { IconButton } from '@/components/common/IconButton';
import { Badge } from '@/components/common/Badge';
import { SaveStatusIndicator } from '@/components/common/SaveStatusIndicator';
import { useProjects } from '@/hooks/useProjects';
import { cn } from '@/lib/cn';

interface SidebarProps {
  onNewProject: () => void;
  /** Mobile drawer only: closes the drawer. */
  onClose?: () => void;
  className?: string;
}

const navItems = [
  { to: '/dashboard', label: 'Home', icon: House, end: true },
  { to: '/dashboard/projects', label: 'My Projects', icon: FolderOpen, end: false },
  { to: '/dashboard/settings', label: 'Settings', icon: Settings, end: false },
];

export function Sidebar({ onNewProject, onClose, className }: SidebarProps) {
  const { userProjects, saveStatus, isStorageAvailable } = useProjects();

  return (
    <aside className={cn('flex h-full w-64 flex-col border-r border-white/5 bg-ink-850/90 backdrop-blur-xl', className)}>
      <div className="flex h-16 items-center justify-between px-5">
        <Logo to="/" />
        {onClose && <IconButton label="Close navigation" icon={<X className="size-5" />} size="sm" onClick={onClose} />}
      </div>

      <div className="px-4 pt-2">
        <Button fullWidth leftIcon={<Plus className="size-4" />} onClick={onNewProject} disabled={!isStorageAvailable}>
          New Project
        </Button>
      </div>

      <nav className="mt-6 flex-1 px-3" aria-label="Dashboard">
        <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.16em] text-fg-subtle uppercase">Workspace</p>
        <ul className="space-y-1">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={onClose}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                    isActive ? 'bg-white/[0.07] text-fg' : 'text-fg-muted hover:bg-white/[0.04] hover:text-fg',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand-gradient" />
                    )}
                    <Icon className={cn('size-[18px]', isActive ? 'text-violet-300' : 'text-fg-subtle group-hover:text-fg-muted')} />
                    <span className="flex-1">{label}</span>
                    {label === 'My Projects' && userProjects.length > 0 && (
                      <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-fg-muted">{userProjects.length}</span>
                    )}
                    {label === 'Settings' && <Badge className="!px-1.5 !py-0 text-[10px]">Soon</Badge>}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-3 p-4">
        <div className="rounded-xl border border-white/5 bg-gradient-to-br from-violet-500/10 via-blue-500/5 to-cyan-400/10 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-fg">Local Storage</p>
            <SaveStatusIndicator status={saveStatus} />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-fg-muted">
            Your projects are automatically saved in your browser with IndexedDB and remain available after refreshing.
          </p>
        </div>
        <Link
          to="/"
          onClick={onClose}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-fg-subtle transition hover:bg-white/[0.04] hover:text-fg"
        >
          <Globe className="size-4" /> Back to website
        </Link>
      </div>
    </aside>
  );
}
