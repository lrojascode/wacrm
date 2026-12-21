'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { cn } from '@/lib/utils';

const base =
  'inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium transition-colors pointer-coarse:min-h-11';
const active = 'bg-secondary text-secondary-foreground';
const idle = 'text-muted-foreground hover:text-foreground';

/** Las dos vistas de Embudos. Sin permiso de informes no hay nada que elegir. */
export function PipelineTabs({ current }: { current: 'board' | 'losses' }) {
  const t = useTranslations('Pipelines.tabs');
  const { can } = useWorkspacePermissions();
  if (!can('reports.read')) return null;
  return (
    <nav
      aria-label={t('label')}
      className="bg-muted/60 flex w-fit items-center gap-1 rounded-lg p-1"
    >
      <Link
        href="/pipelines"
        aria-current={current === 'board' ? 'page' : undefined}
        className={cn(base, current === 'board' ? active : idle)}
      >
        {t('board')}
      </Link>
      <Link
        href="/pipelines/losses"
        aria-current={current === 'losses' ? 'page' : undefined}
        className={cn(base, current === 'losses' ? active : idle)}
      >
        {t('losses')}
      </Link>
    </nav>
  );
}
