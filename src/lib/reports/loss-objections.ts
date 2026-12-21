// Objeciones detectadas por la IA en los chats de los negocios perdidos.
// Puro: lo usan el navegador y el servidor.

export const LOSS_OBJECTIONS = [
  'price',
  'payment',
  'shipping',
  'stock',
  'product_fit',
  'competitor',
  'trust',
  'timing',
  'slow_response',
  'no_reply',
  'service',
  'not_a_lead',
  'other',
  'unclear',
] as const;
export type LossObjection = (typeof LOSS_OBJECTIONS)[number];

/** Lo que el modelo concluye de un chat, ya validado. */
export interface LossVerdict {
  category: LossObjection;
  secondary: Exclude<LossObjection, 'unclear'> | null;
  label: string | null;
  quote: string | null;
  agrees: 'yes' | 'no' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
}

export interface AnalysisItem {
  seq: number;
  deal_id: string | null;
  title: string | null;
  /** Ya con «confianza baja = unclear» aplicado por la base. */
  category: LossObjection;
  secondary: string | null;
  label: string | null;
  quote: string | null;
  agrees: 'yes' | 'no' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
  reason_id: string | null;
  reason: string | null;
  conversation_id: string | null;
}

export interface ObjectionStat {
  category: LossObjection;
  chats: number;
  /** Sobre los chats leídos, de 0 a 1. */
  share: number;
  /** Hasta tres, las de confianza alta primero. */
  quotes: {
    quote: string;
    label: string | null;
    deal_id: string | null;
    conversation_id: string | null;
  }[];
}

export interface AnalysisSummary {
  read: number;
  objections: ObjectionStat[];
  /** Chats con motivo marcado y veredicto «sí» o «no». */
  compared: number;
  /** De esos, los que dicen «no». */
  disagree: number;
  /** Motivo marcado frente a categoría detectada, solo donde no coinciden; más chats primero. */
  mismatches: {
    reason_id: string;
    reason: string | null;
    category: LossObjection;
    chats: number;
  }[];
}

const MAX_QUOTES = 3;
const MAX_MISMATCHES = 10;

export function summarizeAnalysis(
  items: readonly AnalysisItem[]
): AnalysisSummary {
  const read = items.length;

  const byCategory = new Map<LossObjection, AnalysisItem[]>();
  for (const item of items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }
  const objections: ObjectionStat[] = [...byCategory.entries()].map(
    ([category, list]) => ({
      category,
      chats: list.length,
      share: list.length / read,
      quotes: list
        .filter((item) => item.quote !== null)
        .sort(
          (x, y) =>
            Number(y.confidence === 'high') - Number(x.confidence === 'high') ||
            x.seq - y.seq
        )
        .slice(0, MAX_QUOTES)
        .map((item) => ({
          quote: item.quote as string,
          label: item.label,
          deal_id: item.deal_id,
          conversation_id: item.conversation_id,
        })),
    })
  );
  // `unclear` siempre al final; el resto, más chats primero y, a igualdad, el
  // orden de las categorías.
  const rank = (category: LossObjection) => (category === 'unclear' ? 1 : 0);
  objections.sort(
    (x, y) =>
      rank(x.category) - rank(y.category) ||
      y.chats - x.chats ||
      LOSS_OBJECTIONS.indexOf(x.category) - LOSS_OBJECTIONS.indexOf(y.category)
  );

  const compared = items.filter(
    (item) => item.reason_id !== null && item.agrees !== 'unknown'
  );
  const disagreeing = compared.filter((item) => item.agrees === 'no');

  const groups = new Map<
    string,
    {
      reason_id: string;
      reason: string | null;
      category: LossObjection;
      chats: number;
    }
  >();
  for (const item of disagreeing) {
    const key = `${item.reason_id}|${item.category}`;
    const group = groups.get(key);
    if (group) group.chats += 1;
    else
      groups.set(key, {
        reason_id: item.reason_id as string,
        reason: item.reason,
        category: item.category,
        chats: 1,
      });
  }
  const mismatches = [...groups.values()]
    .sort(
      (x, y) =>
        y.chats - x.chats || (x.reason ?? '').localeCompare(y.reason ?? '')
    )
    .slice(0, MAX_MISMATCHES);

  return {
    read,
    objections,
    compared: compared.length,
    disagree: disagreeing.length,
    mismatches,
  };
}
