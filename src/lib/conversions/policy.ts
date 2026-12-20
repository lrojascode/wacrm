/** Segundos que una pasada conserva una fila reservada. La petición a Meta se corta a los 15 s. */
export const LEASE_SECONDS = 120;
/** Filas que una pasada intenta como mucho. */
export const MAX_EVENTS_PER_RUN = 200;
/** Tiempo de una pasada antes de dejar de reservar. La ruta tiene 60 s. */
export const RUN_BUDGET_MS = 40_000;
/**
 * Qué hacer cuando la petición pudo salir y no hubo respuesta.
 * 'hold': la fila queda sin confirmar y solo el propietario la reenvía.
 * 'retry': se reintenta como un error temporal.
 */
export const AMBIGUOUS_OUTCOME: 'hold' | 'retry' = 'hold';
