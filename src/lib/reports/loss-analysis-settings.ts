// Opciones de los ajustes del análisis de pérdidas con IA. Puro: lo usan el
// navegador y el servidor (`loss-analysis.ts` las reexporta).

export const SAMPLE_CHOICES = [30, 60, 100, 200] as const;
export const BUDGET_CHOICES = [100_000, 300_000, 600_000, 1_000_000] as const;
