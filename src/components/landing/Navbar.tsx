import { useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { Logo } from '@/components/common/Logo';
import { Button, ButtonLink } from '@/components/common/Button';
import { IconButton } from '@/components/common/IconButton';
import { useScrolled } from '@/hooks/useScrolled';
import { useToast } from '@/hooks/useToast';
import { cn } from '@/lib/cn';
import { landingNavLinks } from './navLinks';

export function Navbar() {
  const scrolled = useScrolled();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { notify } = useToast();

  const onSignIn = () =>
    notify({
      title: 'Sign in is coming later',
      description: 'Mixora works fully in your browser — no account needed. Just start creating.',
    });

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-all duration-300',
        scrolled || mobileOpen
          ? 'border-b border-white/5 bg-ink-900/80 backdrop-blur-xl'
          : 'border-b border-transparent bg-transparent',
      )}
    >
      <nav className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 lg:px-8" aria-label="Main">
        <Logo />

        <ul className="hidden items-center gap-1 md:flex">
          {landingNavLinks.map((link) => (
            <li key={link.href}>
              <a
                href={link.href}
                className="rounded-lg px-3.5 py-2 text-sm font-medium text-fg-muted transition hover:bg-white/5 hover:text-fg"
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="hidden items-center gap-2 md:flex">
          <Button variant="ghost" size="sm" onClick={onSignIn}>
            Sign In
          </Button>
          <ButtonLink to="/dashboard" size="sm" rightIcon={<ArrowRight className="size-4 transition group-hover:translate-x-0.5" />}>
            Start Creating
          </ButtonLink>
        </div>

        <IconButton
          className="md:hidden"
          label={mobileOpen ? 'Close menu' : 'Open menu'}
          icon={mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav"
          onClick={() => setMobileOpen((o) => !o)}
        />
      </nav>

      {mobileOpen && (
        <div id="mobile-nav" className="animate-fade-in border-t border-white/5 px-5 pt-2 pb-5 md:hidden">
          <ul className="flex flex-col">
            {landingNavLinks.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className="block rounded-lg px-3 py-3 text-sm font-medium text-fg-muted hover:bg-white/5 hover:text-fg"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" onClick={onSignIn}>
              Sign In
            </Button>
            <ButtonLink to="/dashboard" size="sm">
              Start Creating
            </ButtonLink>
          </div>
        </div>
      )}
    </header>
  );
}
