import type { ReactNode } from 'react';

interface DashboardSectionProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}

export function DashboardSection({ title, description, actions, children, id }: DashboardSectionProps) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section aria-labelledby={headingId} className="mt-12">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={headingId} className="font-display text-lg font-semibold text-fg">
            {title}
          </h2>
          {description && <p className="mt-1 text-sm text-fg-subtle">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
