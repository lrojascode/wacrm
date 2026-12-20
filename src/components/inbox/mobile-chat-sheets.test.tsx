// PROD-005, UX-006: el negocio del contacto, visto y movido desde el chat.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from '@/components/contacts/testing';
import { useContactDeal } from '@/hooks/use-contact-deal';
import type { Contact, Conversation } from '@/types';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('./contact-sidebar', () => ({
  ContactSidebar: ({ onDealSaved }: { onDealSaved?: () => void }) => (
    <button onClick={onDealSaved}>negocio guardado</button>
  ),
}));
const { MobileChatSheets } = await import('./mobile-chat-sheets');
const { MobileContactProfile } = await import('./mobile-contact-profile');

type Row = {
  id: string;
  title: string;
  pipeline_id: string;
  stage_id: string;
  status: string;
  updated_at: string;
};
let deal: Row | null;
let updates = 0;
const roles = [null, 'quoting', 'won', 'lost'];
const stages = ['Nuevo', 'Cotizado', 'Ganado', 'Perdido'].map(
  (name, position) => ({
    id: `s${position}`,
    pipeline_id: 'p',
    name,
    position,
    role: roles[position],
  })
);
const actions = { onQuoting: vi.fn(), onWon: vi.fn(), onLost: vi.fn() };
beforeEach(() => {
  deal = {
    id: 'd',
    title: 'Pedido de Ana',
    pipeline_id: 'p',
    stage_id: 's0',
    status: 'open',
    updated_at: '2026-12-01T10:00:00Z',
  };
  updates = 0;
  Object.values(actions).forEach((action) => action.mockClear());
  mocks.client = fakeDb((call) => {
    if (call.table === 'pipeline_stages') return { data: stages };
    if (call.op === 'update') {
      updates++;
      Object.assign(deal!, call.payload);
      return { data: { id: 'd' } };
    }
    return {
      data: deal
        ? [{ ...deal, stage: stages.find(({ id }) => id === deal!.stage_id) }]
        : [],
    };
  }).client;
});

function Chat({
  profile = false,
  canMoveDeal = true,
}: {
  profile?: boolean;
  canMoveDeal?: boolean;
}) {
  const contactDeal = useContactDeal('ana', true);
  const [sheet, setSheet] = useState<'stage' | 'quick' | null>(null);
  return (
    <>
      <button onClick={() => setSheet('stage')}>abrir etapa</button>
      <button onClick={() => setSheet('quick')}>abrir acciones</button>
      <MobileChatSheets
        sheet={sheet}
        onSheetChange={() => setSheet(null)}
        status="open"
        snoozed={false}
        owner={{ kind: 'none' }}
        profiles={[]}
        getPresence={() => 'offline'}
        aiAvailable={false}
        canWrite
        canViewContact
        canReadPipeline
        canMoveDeal={canMoveDeal}
        contactDeal={contactDeal}
        onAssign={vi.fn()}
        onSnooze={vi.fn()}
        onStatusChange={vi.fn()}
        onViewContact={vi.fn()}
        refreshing={false}
        {...actions}
      />
      {profile && (
        <MobileContactProfile
          open
          onOpenChange={vi.fn()}
          contact={{ id: 'ana', name: 'Ana', phone: '51' } as Contact}
          conversation={{ id: 'A', status: 'open' } as Conversation}
          ownerLabel="Yo"
          stageLabel={contactDeal.deal?.stage?.name ?? 'Sin etapa'}
          onDealSaved={contactDeal.reload}
        />
      )}
    </>
  );
}
const move = async (stage: string) => {
  await act(async () => fireEvent.click(screen.getByText('abrir etapa')));
  await act(async () => fireEvent.click(await screen.findByText(stage)));
};

it('un negocio creado en el perfil existe enseguida para el chat', async () => {
  const created = deal;
  deal = null;
  renderEs(<Chat profile />);
  expect(await screen.findByText('Sin etapa')).toBeVisible();
  deal = created;
  await act(async () => fireEvent.click(screen.getByText('negocio guardado')));
  expect(await screen.findByText('Nuevo')).toBeVisible();
});

it('llevarlo a la etapa de Ganados pide el monto', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await move('Ganado');
  await waitFor(() => expect(actions.onWon).toHaveBeenCalledOnce());
  expect(updates).toBe(0);
  expect(deal).toMatchObject({ stage_id: 's0', status: 'open' });
});

it('llevarlo a la etapa de Perdidos pide el motivo', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await move('Perdido');
  await waitFor(() => expect(actions.onLost).toHaveBeenCalledOnce());
  expect(updates).toBe(0);
});

it('las acciones rápidas ofrecen Cotizando, Ganado y Perdido', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await act(async () => fireEvent.click(screen.getByText('abrir acciones')));
  await act(async () => fireEvent.click(await screen.findByText('Cotizando')));
  await waitFor(() => expect(actions.onQuoting).toHaveBeenCalledOnce());
  await act(async () => fireEvent.click(screen.getByText('abrir acciones')));
  await act(async () => fireEvent.click(await screen.findByText('Ganado')));
  await waitFor(() => expect(actions.onWon).toHaveBeenCalledOnce());
  await act(async () => fireEvent.click(screen.getByText('abrir acciones')));
  await act(async () => fireEvent.click(await screen.findByText('Perdido')));
  await waitFor(() => expect(actions.onLost).toHaveBeenCalledOnce());
});

it('sin permiso para mover negocios las acciones rápidas no los ofrecen', async () => {
  renderEs(<Chat canMoveDeal={false} />);
  await act(async () => {});
  await act(async () => fireEvent.click(screen.getByText('abrir acciones')));
  expect(await screen.findByText('Cambiar etapa comercial')).toBeVisible();
  expect(screen.queryByText('Cotizando')).toBeNull();
  expect(screen.queryByText('Ganado')).toBeNull();
});

it('una etapa intermedia no pregunta nada', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await move('Cotizado');
  await waitFor(() =>
    expect(deal).toMatchObject({ stage_id: 's1', status: 'open' })
  );
  expect(actions.onWon).not.toHaveBeenCalled();
  expect(actions.onLost).not.toHaveBeenCalled();
});
