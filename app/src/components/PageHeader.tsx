import type { ReactNode } from 'react';
import PageIntro, { type PageKey } from './PageIntro';

/** The top of every page: its title, one sentence and the actions on the right, which wrap under them when narrow. */
export default function PageHeader({ page, title, actions }: { page: PageKey; title: string; actions?: ReactNode }) {
  return (
    <header data-testid="page-header" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 grow basis-60 flex-col gap-1">
        <h1 className="text-lg font-bold tracking-tight sm:text-2xl">{title}</h1>
        <PageIntro page={page} />
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
