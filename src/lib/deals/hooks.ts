import {
  cancelUndoneConversions,
  enqueueDealConversions,
} from '@/lib/conversions/enqueue';
import { log } from '@/lib/observability/log';

export type DealSource = 'chat' | 'board' | 'form' | 'automation';

export interface DealWonEvent {
  accountId: string;
  /** `deal_transitions.id`: único por venta registrada; cambia si el negocio se reabre y se vuelve a ganar. */
  transitionId: string;
  dealId: string;
  contactId: string | null;
  conversationId: string | null;
  /** Monto de la venta, en `currency`. */
  value: number;
  /** Código ISO en mayúsculas. */
  currency: string;
  /** Instante del cierre, ISO en UTC (`deals.closed_at`). */
  closedAt: string;
  /** Hasta ese instante el servidor acepta deshacer (cierre + 15 s). */
  undoUntil: string;
  /** El contacto no tenía otro negocio ganado. Nulo si el negocio no tiene contacto. */
  isNewCustomer: boolean | null;
  /** El negocio no existía y lo creó este cierre. */
  createdDeal: boolean;
  actorUserId: string | null;
  source: DealSource;
}

export interface DealUndoneEvent {
  accountId: string;
  transitionId: string;
  action: 'won' | 'lost';
  /** Nulo si el negocio lo creó ese cierre: al deshacer se borró. */
  dealId: string | null;
  actorUserId: string | null;
}

export interface DealQuotingEvent {
  accountId: string;
  dealId: string;
  contactId: string;
  created: boolean;
  actorUserId: string | null;
}

export interface DealReopenedEvent {
  accountId: string;
  transitionId: string;
  dealId: string;
  previousStatus: 'won' | 'lost';
  actorUserId: string | null;
}

/** Un fallo del aviso a anuncios nunca impide cerrar, deshacer ni reabrir: la tarea programada lo recoge. */
async function guarded(hook: string, run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    log.error('conversions.hook_failed', { code: hook, error });
  }
}

/** Una venta quedó registrada: se anota su aviso a anuncios. Sale tras el plazo de deshacer. */
export async function onDealWon(event: DealWonEvent): Promise<void> {
  await guarded('onDealWon', () =>
    enqueueDealConversions(event.accountId, event.dealId)
  );
}
/** Un cierre (ganado o perdido) se deshizo dentro del plazo: su aviso ya no sale. */
export async function onDealCloseUndone(event: DealUndoneEvent): Promise<void> {
  if (event.action !== 'won') return;
  await guarded('onDealCloseUndone', () =>
    cancelUndoneConversions(event.accountId, event.transitionId)
  );
}
/** El botón Cotizando movió o creó un negocio en la etapa de Cotizando. */
export async function onDealQuoting(event: DealQuotingEvent): Promise<void> {
  await guarded('onDealQuoting', () =>
    enqueueDealConversions(event.accountId, event.dealId)
  );
}
/** Un negocio cerrado volvió a estar abierto pasado el plazo de deshacer. Lo pendiente lo resuelve la reserva al mirar el negocio. */
export async function onDealReopened(event: DealReopenedEvent): Promise<void> {
  void event;
}
