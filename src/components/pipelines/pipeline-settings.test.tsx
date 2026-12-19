import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from '@/components/contacts/testing';
import type { Pipeline, PipelineStage } from '@/types';
import { PipelineSettings } from './pipeline-settings';

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: mocks.client }));
vi.mock('sonner', () => ({
  toast: { error: mocks.error, warning: mocks.warning, success: vi.fn() },
}));

const pipeline = { id: 'embudo', name: 'Ventas' } as Pipeline;
const stages: PipelineStage[] = [
  {
    id: 'nuevo',
    pipeline_id: pipeline.id,
    name: 'Nuevo',
    position: 0,
    color: '#222222',
    created_at: '2026-01-01T00:00:00Z',
    role: null,
  },
  {
    id: 'ganados',
    pipeline_id: pipeline.id,
    name: 'Ganados',
    position: 1,
    color: '#444444',
    created_at: '2026-01-01T00:00:00Z',
    role: 'won',
  },
];

const open = () =>
  renderEs(
    <PipelineSettings
      open
      pipeline={pipeline}
      stages={stages}
      onOpenChange={vi.fn()}
      onPipelinesChanged={vi.fn()}
      onStagesChanged={vi.fn()}
      onCreateNewPipeline={vi.fn()}
    />
  );

beforeEach(() => vi.clearAllMocks());

it('asigna un papel a una sola etapa y guarda ambas filas juntas', async () => {
  const db = fakeDb();
  mocks.client.mockReturnValue(db.client);
  open();
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Papel de la etapa Nuevo' }),
    { target: { value: 'won' } }
  );
  expect(
    screen.getByRole('combobox', { name: 'Papel de la etapa Ganados' })
  ).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: /guardar/i }));
  await waitFor(() =>
    expect(db.calls.find((call) => call.op === 'upsert')?.payload).toEqual([
      expect.objectContaining({ id: 'nuevo', role: 'won' }),
      expect.objectContaining({ id: 'ganados', role: null }),
    ])
  );
});

it('conserva las etapas cuando la futura etapa de cierre tiene negocios abiertos', async () => {
  const db = fakeDb((call) =>
    call.table === 'deals' ? { count: 2 } : undefined
  );
  mocks.client.mockReturnValue(db.client);
  open();
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Papel de la etapa Nuevo' }),
    { target: { value: 'lost' } }
  );
  fireEvent.click(screen.getByRole('button', { name: /guardar/i }));
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith(
      expect.stringContaining('tiene negocios abiertos')
    )
  );
  expect(db.calls.some((call) => call.op === 'upsert')).toBe(false);
});
