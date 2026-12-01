import { Home } from 'lucide-react';
import { ButtonLink } from '@/components/common/Button';
import { LogoMark } from '@/components/common/Logo';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 text-center">
      <div className="grid-backdrop pointer-events-none absolute inset-0" />
      <LogoMark className="relative size-14" />
      <p className="relative mt-8 font-display text-7xl font-semibold text-gradient">404</p>
      <h1 className="relative mt-4 font-display text-2xl font-semibold text-fg">This track doesn't exist</h1>
      <p className="relative mt-2 max-w-md text-fg-muted">The page you're looking for couldn't be found.</p>
      <ButtonLink to="/" className="relative mt-8" leftIcon={<Home className="size-4" />}>
        Back to home
      </ButtonLink>
    </div>
  );
}
