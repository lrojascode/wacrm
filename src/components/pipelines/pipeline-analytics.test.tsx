import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { PipelineStage } from '@/types';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ defaultCurrency: 'PEN' }),
}));
const { PipelineAnalytics } = await import('./pipeline-analytics');

const show = (losses: Parameters<typeof PipelineAnalytics>[0]['losses']) =>
  renderEs(
    <PipelineAnalytics
      stages={[] as PipelineStage[]}
      groups={[]}
      teamGroups={[]}
      names={new Map()}
      losses={losses}
      lossReasons={[
        { id: 'p', label: 'Precio', archived_at: null },
        { id: 'o', label: 'Otro', archived_at: '2026-12-01T00:00:00Z' },
      ]}
    />
  );

it('muestra la tabla de motivos cuando hay perdidos', () => {
  show([
    { reason_id: 'p', assigned_to: null, deals: 3, closed_this_month: 1 },
    { reason_id: 'o', assigned_to: null, deals: 1, closed_this_month: 0 },
  ]);
  expect(screen.getByText('Motivos de pérdida')).toBeTruthy();
  expect(screen.getByText('Precio')).toBeTruthy();
  expect(screen.getByText('Otro (archivado)')).toBeTruthy();
  expect(screen.getByText('75%')).toBeTruthy();
});

it('oculta la tabla cuando no hay perdidos', () => {
  show([]);
  expect(screen.queryByText('Motivos de pérdida')).toBeNull();
});
