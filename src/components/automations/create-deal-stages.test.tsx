import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () =>
    Object.assign((key: string) => key, { has: () => true }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const tables: Record<string, unknown[]> = {
  pipelines: [{ id: 'p1', name: 'Ventas' }],
  pipeline_stages: [
    { id: 's-new', name: 'Nuevo', pipeline_id: 'p1', position: 0, role: null },
    {
      id: 's-quote',
      name: 'Cotizando',
      pipeline_id: 'p1',
      position: 1,
      role: 'quoting',
    },
    {
      id: 's-won',
      name: 'Ganados',
      pipeline_id: 'p1',
      position: 2,
      role: 'won',
    },
    {
      id: 's-lost',
      name: 'Perdidos',
      pipeline_id: 'p1',
      position: 3,
      role: 'lost',
    },
  ],
};
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: tables[table] ?? [], error: null }).then(
            resolve
          ),
      };
      return query;
    },
  }),
}));

import { AutomationBuilder, type BuilderStep } from './automation-builder';

const open = (stage_id: string) => {
  const steps: BuilderStep[] = [
    {
      cid: 'c1',
      step_type: 'create_deal',
      step_config: { pipeline_id: 'p1', stage_id, title: 'N', value: 0 },
    },
  ];
  render(
    <AutomationBuilder
      initial={{
        name: 'Prueba',
        description: '',
        trigger_type: 'new_message_received',
        trigger_config: {},
        is_active: false,
        steps,
      }}
    />
  );
  fireEvent.click(screen.getByText('steps.create_deal'));
};
const stageSelect = async () => {
  await screen.findByRole('option', { name: 'Nuevo' });
  return screen
    .getAllByRole('combobox')
    .find((c) => within(c).queryByText('Nuevo'))!;
};
const names = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('etapa de un paso Crear negocio', () => {
  it('no ofrece las etapas de cierre', async () => {
    open('s-new');
    const list = names(await stageSelect());
    expect(list).toContain('Nuevo');
    expect(list).toContain('Cotizando');
    expect(list).not.toContain('Ganados');
    expect(list).not.toContain('Perdidos');
  });

  it('conserva la etapa de cierre ya guardada, avisando de que cierra negocios', async () => {
    open('s-won');
    const select = await stageSelect();
    expect(select).toHaveValue('s-won');
    expect(names(select).some((n) => n === 'pipelines.stageClosesDeals')).toBe(
      true
    );
    expect(names(select)).not.toContain('Perdidos');
  });
});
