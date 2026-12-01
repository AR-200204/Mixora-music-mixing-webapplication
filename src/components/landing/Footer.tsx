import { Link } from 'react-router';
import { Logo } from '@/components/common/Logo';
import { landingNavLinks } from './navLinks';

const appLinks = [
  { label: 'Dashboard', to: '/dashboard' },
  { label: 'My Projects', to: '/dashboard/projects' },
];

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-white/5 bg-ink-950/60">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 sm:grid-cols-2 lg:grid-cols-4 lg:px-8">
        <div className="lg:col-span-2">
          <Logo />
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-fg-muted">
            Mixora is a browser-based music mixing studio. Trim, arrange and blend your favourite songs into your own
            mix — no experience or installation required.
          </p>
          <p className="mt-4 text-sm font-medium text-gradient">Your Music. Your Mix. Your Creativity.</p>
        </div>

        <nav aria-label="Product">
          <h3 className="text-xs font-semibold tracking-[0.18em] text-fg-subtle uppercase">Product</h3>
          <ul className="mt-4 space-y-3 text-sm">
            {landingNavLinks.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="text-fg-muted transition hover:text-fg">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="App">
          <h3 className="text-xs font-semibold tracking-[0.18em] text-fg-subtle uppercase">App</h3>
          <ul className="mt-4 space-y-3 text-sm">
            {appLinks.map((link) => (
              <li key={link.to}>
                <Link to={link.to} className="text-fg-muted transition hover:text-fg">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/5">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-5 py-6 text-xs text-fg-subtle sm:flex-row lg:px-8">
          <p>© {year} Mixora. All rights reserved.</p>
          <p>Made for music lovers. Runs entirely in your browser.</p>
        </div>
      </div>
    </footer>
  );
}
